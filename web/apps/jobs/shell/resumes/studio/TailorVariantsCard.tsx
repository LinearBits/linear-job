import { useToast } from '@linearbits/shared/ui/toast';
import {
  CloudUploadIcon,
  DownloadIcon,
  FileTextIcon,
  Loader2Icon,
  RotateCcwIcon,
  Trash2Icon,
} from 'lucide-react';
import { MenuItem, MoreMenu } from '@jobs/shell/hub/shared/JobsCondense';
import { updateResumeVariantTemplate } from '../data/resumesApi';
import { StudioCard } from '../workspace/ResumeStudioPanels';
import type { useStudioTailor } from './useStudioTailor';

/**
 * Saved tailored variants list inside the Tailor dock panel. Shows template
 * inheritance overrides and base-update indicators, with 0-token template reset.
 */
export function TailorVariantsCard({ tailor }: { tailor: ReturnType<typeof useStudioTailor> }) {
  const { push: toast } = useToast();
  if (!tailor.canSaveVariants) return null;
  return (
    <StudioCard
      title="Variants"
      collapsible
      defaultOpen={tailor.variants.length > 0}
      summary={tailor.variants.length || 'None yet'}
      aside={<span className="resume-studio-card__count">{tailor.variants.length}</span>}
    >
      {tailor.variants.length === 0 ? (
        <p className="resume-panel__hint">Drafts you save as a variant appear here.</p>
      ) : (
        <ul className="rstudio-variants">
          {tailor.variants.map((variant) => {
            const open = tailor.draft?.variantId === variant.id;
            const name = variant.label || variant.targetRole || variant.focus;
            const busyHere = tailor.exporting?.startsWith(`${variant.id}:`) ?? false;
            return (
              <li key={variant.id} data-open={open || undefined}>
                <button
                  tabIndex={0}
                  type="button"
                  className="rstudio-variants__open"
                  onClick={() => (open ? tailor.closeDraft() : tailor.openVariant(variant))}
                  aria-pressed={open}
                >
                  <span className="truncate">{name}</span>
                  <span className="rstudio-variants__mode">
                    {variant.mode === 'ai' ? 'AI' : 'Rules'}
                  </span>
                  {variant.baseChanged ? (
                    <span
                      className="rounded border border-warn/40 bg-warn/10 px-1 text-[10px] font-medium text-warn"
                      title="Your base résumé was edited after this variant was created. Contact and template changes propagate automatically."
                    >
                      Base updated
                    </span>
                  ) : null}
                  {variant.inheritsTemplate === false && variant.templateId ? (
                    <span
                      className="rounded border border-edge bg-panel2 px-1 text-[10px] text-ink3"
                      title="Uses its own template override instead of inheriting the base résumé"
                    >
                      {variant.templateId}
                    </span>
                  ) : null}
                </button>
                {busyHere ? (
                  <Loader2Icon className="h-3 w-3 shrink-0 animate-spin text-ink3" aria-hidden />
                ) : null}
                <MoreMenu label={`More for ${name}`} iconOnly width={220} hue="indigo">
                  {(close) => (
                    <>
                      <MenuItem
                        icon={DownloadIcon}
                        label="Download PDF"
                        close={close}
                        disabled={tailor.exporting !== null}
                        onClick={() => void tailor.exportVariant(variant, 'pdf')}
                      />
                      <MenuItem
                        icon={FileTextIcon}
                        label="Download Word (DOCX)"
                        close={close}
                        disabled={tailor.exporting !== null}
                        onClick={() => void tailor.exportVariant(variant, 'docx')}
                      />
                      <MenuItem
                        icon={CloudUploadIcon}
                        label="Save DOCX to storage"
                        close={close}
                        disabled={tailor.exporting !== null}
                        onClick={() =>
                          void tailor.exportVariant(variant, 'storage', { storageFormat: 'docx' })
                        }
                      />
                      <MenuItem
                        icon={CloudUploadIcon}
                        label="Save PDF to storage"
                        close={close}
                        disabled={tailor.exporting !== null}
                        onClick={() =>
                          void tailor.exportVariant(variant, 'storage', { storageFormat: 'pdf' })
                        }
                      />
                      {variant.inheritsTemplate === false ? (
                        <MenuItem
                          icon={RotateCcwIcon}
                          label="Inherit base template"
                          close={close}
                          onClick={() => {
                            void updateResumeVariantTemplate(variant.resumeId, variant.id, {
                              inheritTemplate: true,
                            }).then((res) => {
                              if (!res.ok) {
                                toast(res.error || 'Could not reset template.', 'bad');
                                return;
                              }
                              tailor.replaceVariant(res.data);
                              if (tailor.draft?.variantId === variant.id) {
                                tailor.openVariant(res.data, true);
                              }
                              toast('Variant now inherits the base template.', 'good');
                            });
                          }}
                        />
                      ) : null}
                      <MenuItem
                        icon={Trash2Icon}
                        label="Delete variant"
                        close={close}
                        onClick={() => void tailor.removeVariant(variant)}
                      />
                    </>
                  )}
                </MoreMenu>
              </li>
            );
          })}
        </ul>
      )}
    </StudioCard>
  );
}
