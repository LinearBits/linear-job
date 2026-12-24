import { useContext, type ReactNode } from 'react';
import { Button } from '@linearbits/shared/ui/formControls';
import { PanelContext } from '@jobs/hooks/panelContext';

/**
 * The Cancel button of a `SideSheet` or `PipelineDialog`: it closes the way
 * Escape does, so a panel with unsaved edits asks first and a `busy` one stays
 * open. `onCancel` runs in place of closing (it ends an inline edit).
 */
export function PanelCancel({
  onCancel,
  children = 'Cancel',
}: {
  onCancel?: () => void;
  children?: ReactNode;
}) {
  const panel = useContext(PanelContext);
  return (
    <Button
      type="button"
      size="sm"
      variant="quiet"
      disabled={!panel || panel.busy}
      onClick={() => void panel?.close(onCancel)}
    >
      {children}
    </Button>
  );
}
