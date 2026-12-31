from __future__ import annotations

import asyncio
import threading
import weakref
from contextlib import suppress
from functools import partial
from typing import Any

from linearml_resume.api_middleware import _AdmissionSlot


class WorkerCoordinator:
    """Coordinates bounded admission permits and background worker lifecycles."""

    EXTRACTION_CONCURRENCY = 2

    def __init__(self, *, max_concurrent_parses: int, parse_timeout_seconds: float) -> None:
        self.parse_timeout_seconds = parse_timeout_seconds
        self._parser_locks: weakref.WeakKeyDictionary[Any, threading.Lock] = (
            weakref.WeakKeyDictionary()
        )
        self._parser_locks_fallback: dict[int, threading.Lock] = {}
        self._parser_locks_guard = threading.Lock()
        self._parser_scheduling_locks: weakref.WeakKeyDictionary[Any, asyncio.Lock] = (
            weakref.WeakKeyDictionary()
        )
        self._parser_scheduling_locks_fallback: dict[int, asyncio.Lock] = {}
        self._parser_scheduling_locks_guard = threading.Lock()
        self._timed_out_tasks: weakref.WeakKeyDictionary[Any, set[asyncio.Task[Any]]] = (
            weakref.WeakKeyDictionary()
        )
        self._timed_out_tasks_fallback: dict[int, set[asyncio.Task[Any]]] = {}
        self._timed_out_tasks_guard = threading.Lock()

        self.extraction_admission = threading.Semaphore(self.EXTRACTION_CONCURRENCY)
        self._extraction_workers: set[asyncio.Task[Any]] = set()
        self._extraction_worker_guard = threading.Lock()

        self.parse_admission = threading.Semaphore(max_concurrent_parses)
        self._parse_workers: set[asyncio.Task[Any]] = set()
        self._parse_worker_guard = threading.Lock()

        self._health_worker: asyncio.Task[Any] | None = None
        self._health_worker_guard = threading.Lock()

        self.llm_test_admission_lock = threading.Lock()
        self._llm_test_worker: asyncio.Task[Any] | None = None
        self._llm_test_worker_guard = threading.Lock()

    def retire_parser(self, parser: Any) -> None:
        identity = id(parser)
        with self._parser_locks_guard:
            with suppress(TypeError):
                self._parser_locks.pop(parser, None)
            self._parser_locks_fallback.pop(identity, None)
        with self._parser_scheduling_locks_guard:
            with suppress(TypeError):
                self._parser_scheduling_locks.pop(parser, None)
            self._parser_scheduling_locks_fallback.pop(identity, None)
        with self._timed_out_tasks_guard:
            with suppress(TypeError):
                self._timed_out_tasks.pop(parser, None)
            self._timed_out_tasks_fallback.pop(identity, None)

    def parser_lock(self, parser: Any) -> threading.Lock:
        with self._parser_locks_guard:
            try:
                lock = self._parser_locks.get(parser)
                if lock is None:
                    lock = threading.Lock()
                    self._parser_locks[parser] = lock
                return lock
            except TypeError:
                return self._parser_locks_fallback.setdefault(id(parser), threading.Lock())

    def parser_scheduling_lock(self, parser: Any) -> asyncio.Lock:
        with self._parser_scheduling_locks_guard:
            try:
                lock = self._parser_scheduling_locks.get(parser)
                if lock is None:
                    lock = asyncio.Lock()
                    self._parser_scheduling_locks[parser] = lock
                return lock
            except TypeError:
                return self._parser_scheduling_locks_fallback.setdefault(id(parser), asyncio.Lock())

    @staticmethod
    def consume_worker(task: asyncio.Task[Any]) -> None:
        with suppress(asyncio.CancelledError):
            task.exception()

    def _forget_worker(self, ref_or_id: weakref.ref[Any] | int, task: asyncio.Task[Any]) -> None:
        with self._timed_out_tasks_guard:
            if isinstance(ref_or_id, int):
                tasks = self._timed_out_tasks_fallback.get(ref_or_id)
                if tasks is not None:
                    tasks.discard(task)
                    if not tasks:
                        self._timed_out_tasks_fallback.pop(ref_or_id, None)
            else:
                parser = ref_or_id()
                if parser is not None:
                    tasks = self._timed_out_tasks.get(parser)
                    if tasks is not None:
                        tasks.discard(task)
                        if not tasks:
                            with suppress(TypeError):
                                self._timed_out_tasks.pop(parser, None)
        self.consume_worker(task)

    def track_worker(self, parser: Any, task: asyncio.Task[Any]) -> None:
        with self._timed_out_tasks_guard:
            try:
                ref: weakref.ref[Any] | int = weakref.ref(parser)
                tasks = self._timed_out_tasks.get(parser)
                if tasks is None:
                    tasks = set()
                    self._timed_out_tasks[parser] = tasks
            except TypeError:
                ref = id(parser)
                tasks = self._timed_out_tasks_fallback.setdefault(ref, set())
            tasks.add(task)
        task.add_done_callback(partial(self._forget_worker, ref))

    def parser_worker_is_busy(self, parser: Any) -> bool:
        completed: list[asyncio.Task[Any]] = []
        with self._timed_out_tasks_guard:
            try:
                tasks = self._timed_out_tasks.get(parser)
                fallback = False
            except TypeError:
                tasks = self._timed_out_tasks_fallback.get(id(parser))
                fallback = True
            if not tasks:
                return False
            completed = [task for task in tasks if task.done()]
            tasks.difference_update(completed)
            if not tasks:
                if fallback:
                    self._timed_out_tasks_fallback.pop(id(parser), None)
                else:
                    with suppress(TypeError):
                        self._timed_out_tasks.pop(parser, None)
            busy = bool(tasks)
        for task in completed:
            self.consume_worker(task)
        return busy

    def _forget_parse_worker(self, slot: _AdmissionSlot, task: asyncio.Task[Any]) -> None:
        with self._parse_worker_guard:
            self._parse_workers.discard(task)
        slot.release()
        self.consume_worker(task)

    def track_parse_worker(self, slot: _AdmissionSlot, task: asyncio.Task[Any]) -> None:
        with self._parse_worker_guard:
            self._parse_workers.add(task)
        slot.claim()
        task.add_done_callback(partial(self._forget_parse_worker, slot))

    def _forget_extraction_worker(self, task: asyncio.Task[Any]) -> None:
        with self._extraction_worker_guard:
            self._extraction_workers.discard(task)
        self.extraction_admission.release()
        self.consume_worker(task)

    def track_extraction_worker(self, task: asyncio.Task[Any]) -> None:
        with self._extraction_worker_guard:
            self._extraction_workers.add(task)
        task.add_done_callback(self._forget_extraction_worker)

    def _forget_health_worker(self, task: asyncio.Task[Any]) -> None:
        with self._health_worker_guard:
            if self._health_worker is task:
                self._health_worker = None
        self.consume_worker(task)

    def current_health_worker(self) -> asyncio.Task[Any] | None:
        completed: asyncio.Task[Any] | None = None
        with self._health_worker_guard:
            if self._health_worker is not None and self._health_worker.done():
                completed = self._health_worker
                self._health_worker = None
            worker = self._health_worker
        if completed is not None:
            self.consume_worker(completed)
        return worker

    def track_health_worker(self, task: asyncio.Task[Any]) -> None:
        with self._health_worker_guard:
            self._health_worker = task
        task.add_done_callback(self._forget_health_worker)

    def _forget_llm_test_worker(self, task: asyncio.Task[Any]) -> None:
        with self._llm_test_worker_guard:
            if self._llm_test_worker is task:
                self._llm_test_worker = None
        self.llm_test_admission_lock.release()
        self.consume_worker(task)

    def track_llm_test_worker(self, task: asyncio.Task[Any]) -> None:
        with self._llm_test_worker_guard:
            self._llm_test_worker = task
        task.add_done_callback(self._forget_llm_test_worker)

    async def drain(self) -> None:
        with self._timed_out_tasks_guard:
            tasks = [task for values in self._timed_out_tasks.values() for task in values]
            tasks.extend(
                task for values in self._timed_out_tasks_fallback.values() for task in values
            )
        with self._parse_worker_guard:
            tasks.extend(self._parse_workers)
        with self._extraction_worker_guard:
            tasks.extend(self._extraction_workers)
        with self._health_worker_guard:
            if self._health_worker is not None:
                tasks.append(self._health_worker)
        with self._llm_test_worker_guard:
            if self._llm_test_worker is not None:
                tasks.append(self._llm_test_worker)
        tasks = list(dict.fromkeys(tasks))
        if tasks:
            _, pending = await asyncio.wait(
                tasks,
                timeout=min(1.0, self.parse_timeout_seconds),
            )
            for task in pending:
                task.cancel()
            if pending:
                await asyncio.gather(*pending, return_exceptions=True)
        with self._timed_out_tasks_guard:
            self._timed_out_tasks.clear()
            self._timed_out_tasks_fallback.clear()
