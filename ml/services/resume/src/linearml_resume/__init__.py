from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from linearml_resume.api import create_app

__all__ = ["create_app"]


def __getattr__(name: str):
    # Spawned PDF workers import this package under the extraction deadline.
    # Keep the web app and résumé parsers out of their startup path.
    if name == "create_app":
        from linearml_resume.api import create_app

        return create_app
    raise AttributeError(name)
