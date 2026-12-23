import { useRef, useState } from 'react';
import { QueryClient, useQuery } from '@tanstack/react-query';
import { CalculatorIcon, PrinterIcon } from 'lucide-react';
import { JobsInlineError } from '@jobs/design/components/JobsInlineError';
import { SideSheet } from '@jobs/shell/pipeline/SideSheet';
import { guideText, readGuide } from './GuidesData';
import { GuideMarkup } from './GuidesMarkup';
import type { WorkspaceFile, WorkspaceProps } from './workspaceTypes';

type Props = WorkspaceProps & { file: WorkspaceFile; close: () => void };

function readWorksheet(html: string, files: WorkspaceFile[], file: WorkspaceFile) {
  const guide = readGuide(html, files, file);
  const target = Number(guide.body.querySelector('progress')?.getAttribute('max'));
  const fields = Array.from(guide.body.querySelectorAll('label input[type="number"]'), (input) => ({
    name: guideText(input.closest('label')),
    step: Number(input.getAttribute('step')),
    min: Number(input.getAttribute('min')),
  }));
  if (
    !Number.isFinite(target) ||
    target <= 0 ||
    !fields.length ||
    fields.some(
      (field) =>
        !field.name ||
        !Number.isFinite(field.min) ||
        !Number.isFinite(field.step) ||
        field.step <= 0,
    )
  ) {
    throw new Error('Invalid worksheet');
  }
  // The live calculator replaces the input labels and the original static status.
  const hidden = new Set(guide.body.querySelectorAll('.inputs, label, progress'));
  const status = guide.body.querySelector('progress')?.closest('aside');
  if (status) hidden.add(status);
  return { guide, fields, target, hidden };
}

// Print only the rendered worksheet. The surrounding records may be confidential.
function printWorksheet(worksheet: HTMLElement) {
  const frame = document.createElement('iframe');
  frame.className = 'ph-no-capture';
  frame.dataset.analyticsSensitive = 'true';
  frame.title = 'Print worksheet';
  frame.style.cssText = 'position:fixed; width:0; height:0; border:0;';
  document.body.append(frame);
  try {
    const doc = frame.contentDocument;
    if (!doc) return;
    const copy = doc.importNode(worksheet, true);
    copy.querySelector('button')?.remove();
    copy.querySelectorAll('label').forEach((label) => (label.style.display = 'block'));
    doc.body.append(copy);
    frame.contentWindow?.print();
  } finally {
    frame.remove();
  }
}

function Worksheet({
  worksheet,
  openFile,
  close,
}: Props & { worksheet: ReturnType<typeof readWorksheet> }) {
  const root = useRef<HTMLDivElement>(null);
  const { guide, fields, target, hidden } = worksheet;
  const [values, setValues] = useState(fields.map(() => ({ hours: 0, invalid: false })));
  const [expanded, setExpanded] = useState(new Set<Element>());
  const sum = Math.round(values.reduce((total, field) => total + field.hours, 0) * 100) / 100;
  const invalid = values.some((field) => field.invalid) || !Number.isFinite(sum);
  const format = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 2 });
  return (
    <div className="records-detail records-worksheet" ref={root}>
      {fields.map(({ name, min, step }, i) => (
        <label key={i}>
          {name}{' '}
          <small>
            Minimum {min} · Step {step}
          </small>
          <input
            type="number"
            min={min}
            step={step}
            placeholder="Hours"
            autoComplete="off"
            aria-invalid={values[i]?.invalid}
            onInput={(e) => {
              const input = e.currentTarget;
              const hours = input.valueAsNumber;
              const next = {
                hours: Number.isFinite(hours) ? hours : 0,
                invalid: !input.validity.valid,
              };
              setValues((old) => old.map((value, index) => (index === i ? next : value)));
            }}
          />
        </label>
      ))}
      <section>
        <progress
          aria-label="Documented hours"
          value={invalid ? 0 : Math.min(target, sum)}
          max={target}
        />
        <p role="status">
          {invalid
            ? 'Check the highlighted hours and use the indicated step for each field.'
            : format(sum) +
              ' of ' +
              format(target) +
              ' hours entered. ' +
              (sum >= target ? 'Target reached.' : format(target - sum) + ' hours remaining.')}
        </p>
        <p>These entries clear when you close the calculator.</p>
      </section>
      <button
        tabIndex={0}
        type="button"
        className="jobs-btn-soft"
        onClick={() => root.current && printWorksheet(root.current)}
      >
        <PrinterIcon size={15} aria-hidden /> Print worksheet
      </button>
      <GuideMarkup
        guide={guide}
        panel={guide.body}
        hidden={hidden}
        counts={new Map()}
        reveal={null}
        expanded={expanded}
        toggle={(el) => {
          const next = new Set(expanded);
          if (next.has(el)) next.delete(el);
          else next.add(el);
          setExpanded(next);
        }}
        follow={(destination) => {
          if ('file' in destination) {
            close();
            openFile(destination.file, destination.anchor);
          }
        }}
      />
    </div>
  );
}

export function RecordsCalculator(props: Props) {
  const { file, files, readText, close } = props;
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { networkMode: 'always', retry: false, staleTime: Infinity, gcTime: 0 },
        },
      }),
  );
  const worksheetQuery = useQuery(
    {
      queryKey: ['private', 'recordsWorksheet', file.id, file.sha256],
      queryFn: async ({ signal }) => readWorksheet(await readText(file, signal), files, file),
    },
    queryClient,
  );
  const worksheet =
    worksheetQuery.isFetching || worksheetQuery.isError ? undefined : worksheetQuery.data;
  return (
    <SideSheet title="Hours calculator" icon={CalculatorIcon} onClose={close}>
      {worksheet ? (
        <Worksheet {...props} worksheet={worksheet} />
      ) : worksheetQuery.isError && !worksheetQuery.isFetching ? (
        <JobsInlineError
          message="The hours worksheet could not be read."
          onRetry={() => {
            void worksheetQuery.refetch();
          }}
        />
      ) : (
        <p role="status">Loading worksheet…</p>
      )}
    </SideSheet>
  );
}
