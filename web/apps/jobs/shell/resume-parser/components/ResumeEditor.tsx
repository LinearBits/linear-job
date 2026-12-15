import { useId, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { Btn, chromeText, cn, PageGrid, Sheet, useUnsavedChanges } from '@linearbits/sdk/ui';
import {
  blankEducation,
  blankExperience,
  blankProject,
  createDraft,
  createResume,
  isDraftChanged,
  type DraftTextField,
  type EditorDraft,
  type EditorExperience,
  type EditorProject,
} from '../lib/editorDraft';
import type { ParsedEducation, ParsedResume } from '../lib/types';
import { EditorSection, Entry, Input, Lines } from './EditorFields';

type TextChange = ChangeEvent<HTMLInputElement | HTMLTextAreaElement>;

/**
 * Correct every parsed detail before choosing a template or downloading.
 * Lists are one entry per line and are normalized only on save. Mounted while
 * open, so each visit starts from the résumé on screen; closing with unsaved
 * corrections asks first.
 */
export function ResumeEditor({
  resume,
  onCancel,
  onSave,
}: {
  readonly resume: ParsedResume;
  readonly onCancel: () => void;
  readonly onSave: (next: ParsedResume) => void;
}) {
  const [draft, setDraft] = useState<EditorDraft>(() => createDraft(resume));
  const formId = useId();
  const dirty = useMemo(() => isDraftChanged(draft, resume), [draft, resume]);
  const { guard, prompt } = useUnsavedChanges(dirty, {
    body: 'Your corrections to this résumé have not been saved.',
  });

  const updateText = (field: DraftTextField) => (event: TextChange) => {
    const value = event.currentTarget.value;
    setDraft((current) => ({ ...current, [field]: value }));
  };
  const patchList = <K extends 'experience' | 'education' | 'projects'>(
    key: K,
    index: number,
    patch: Partial<EditorDraft[K][number]>,
  ) =>
    setDraft((current) => ({
      ...current,
      [key]: current[key].map((entry, entryIndex) =>
        entryIndex === index ? { ...entry, ...patch } : entry,
      ),
    }));
  const removeFrom = (key: 'experience' | 'education' | 'projects', index: number) =>
    setDraft((current) => ({
      ...current,
      [key]: current[key].filter((_, entryIndex) => entryIndex !== index),
    }));
  const experienceText =
    (index: number, field: Exclude<keyof EditorExperience, 'current'>) => (event: TextChange) =>
      patchList('experience', index, { [field]: event.currentTarget.value });
  const educationText = (index: number, field: keyof ParsedEducation) => (event: TextChange) =>
    patchList('education', index, { [field]: event.currentTarget.value });
  const projectText = (index: number, field: keyof EditorProject) => (event: TextChange) =>
    patchList('projects', index, { [field]: event.currentTarget.value });

  const cancel = () => guard(onCancel);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSave(createResume(draft));
  };

  return (
    <Sheet
      open
      onClose={cancel}
      title="Review your details"
      subtitle="Correct the parsed information before choosing a template or downloading."
      footer={
        <>
          <Btn variant="quiet" onClick={cancel}>
            Cancel
          </Btn>
          <Btn variant="primary" type="submit" form={formId}>
            Save corrections
          </Btn>
        </>
      }
    >
      <form id={formId} className="flex flex-col gap-4" onSubmit={submit}>
        <EditorSection title="Profile">
          <PageGrid min="14rem">
            <Input
              label="Full name"
              autoFocus
              autoComplete="name"
              value={draft.name}
              onChange={updateText('name')}
            />
            <Input
              label="Professional headline"
              value={draft.headline}
              onChange={updateText('headline')}
            />
            <Input
              label="Email"
              type="email"
              autoComplete="email"
              value={draft.email}
              onChange={updateText('email')}
            />
            <Input
              label="Phone"
              type="tel"
              autoComplete="tel"
              value={draft.phone}
              onChange={updateText('phone')}
            />
            <Input
              label="Location"
              autoComplete="address-level2"
              value={draft.location}
              onChange={updateText('location')}
            />
            <Lines
              label="Links"
              hint="One website, portfolio, or profile per line"
              rows={2}
              value={draft.links}
              onChange={updateText('links')}
            />
          </PageGrid>
          <Lines
            label="Professional summary"
            rows={4}
            value={draft.summary}
            onChange={updateText('summary')}
          />
          <Lines
            label="Skills"
            hint="One skill per line"
            rows={3}
            value={draft.skills}
            onChange={updateText('skills')}
          />
        </EditorSection>

        <EditorSection
          title="Experience"
          count={draft.experience.length}
          addLabel="Add experience"
          onAdd={() =>
            setDraft((current) => ({
              ...current,
              experience: [...current.experience, blankExperience()],
            }))
          }
        >
          {draft.experience.map((entry, index) => (
            <Entry
              key={entry.uid}
              legend={`Experience ${index + 1}`}
              onRemove={() => removeFrom('experience', index)}
            >
              <PageGrid min="14rem">
                <Input label="Role" value={entry.role} onChange={experienceText(index, 'role')} />
                <Input
                  label="Company"
                  value={entry.company}
                  onChange={experienceText(index, 'company')}
                />
                <Input
                  label="Location"
                  value={entry.location}
                  onChange={experienceText(index, 'location')}
                />
                <Input
                  label="Start date"
                  value={entry.startDate}
                  onChange={experienceText(index, 'startDate')}
                />
                <Input
                  label="End date"
                  value={entry.endDate}
                  disabled={entry.current}
                  onChange={experienceText(index, 'endDate')}
                />
                <label
                  className={cn(chromeText.sm, 'flex items-center gap-2 self-end pb-1.5 text-ink2')}
                >
                  <input
                    type="checkbox"
                    className="erp-check"
                    checked={entry.current}
                    onChange={(event) => {
                      const current = event.currentTarget.checked;
                      patchList('experience', index, {
                        current,
                        ...(current ? { endDate: '' } : {}),
                      });
                    }}
                  />
                  I currently work here
                </label>
              </PageGrid>
              <Lines
                label="Highlights"
                hint="One achievement per line"
                rows={3}
                value={entry.highlights}
                onChange={experienceText(index, 'highlights')}
              />
            </Entry>
          ))}
        </EditorSection>

        <EditorSection
          title="Education"
          count={draft.education.length}
          addLabel="Add education"
          onAdd={() =>
            setDraft((current) => ({
              ...current,
              education: [...current.education, blankEducation()],
            }))
          }
        >
          {draft.education.map((entry, index) => (
            <Entry
              key={entry.uid}
              legend={`Education ${index + 1}`}
              onRemove={() => removeFrom('education', index)}
            >
              <PageGrid min="14rem">
                <Input
                  label="Institution"
                  value={entry.institution}
                  onChange={educationText(index, 'institution')}
                />
                <Input
                  label="Degree"
                  value={entry.degree}
                  onChange={educationText(index, 'degree')}
                />
                <Input
                  label="Field of study"
                  value={entry.field}
                  onChange={educationText(index, 'field')}
                />
                <Input
                  label="Start date"
                  value={entry.startDate}
                  onChange={educationText(index, 'startDate')}
                />
                <Input
                  label="End date"
                  value={entry.endDate}
                  onChange={educationText(index, 'endDate')}
                />
              </PageGrid>
            </Entry>
          ))}
        </EditorSection>

        <EditorSection
          title="Projects"
          count={draft.projects.length}
          addLabel="Add project"
          onAdd={() =>
            setDraft((current) => ({
              ...current,
              projects: [...current.projects, blankProject()],
            }))
          }
        >
          {draft.projects.map((entry, index) => (
            <Entry
              key={entry.uid}
              legend={`Project ${index + 1}`}
              onRemove={() => removeFrom('projects', index)}
            >
              <PageGrid min="14rem">
                <Input
                  label="Project name"
                  value={entry.name}
                  onChange={projectText(index, 'name')}
                />
                <Input
                  label="Project link"
                  inputMode="url"
                  autoComplete="off"
                  value={entry.link}
                  onChange={projectText(index, 'link')}
                />
              </PageGrid>
              <Lines
                label="Description"
                rows={3}
                value={entry.description}
                onChange={projectText(index, 'description')}
              />
              <Lines
                label="Technologies"
                hint="One technology per line"
                rows={2}
                value={entry.technologies}
                onChange={projectText(index, 'technologies')}
              />
            </Entry>
          ))}
        </EditorSection>

        <EditorSection title="Additional details">
          <PageGrid min="14rem">
            <Lines
              label="Certifications"
              hint="One certification per line"
              rows={3}
              value={draft.certifications}
              onChange={updateText('certifications')}
            />
            <Lines
              label="Awards"
              hint="One award per line"
              rows={3}
              value={draft.awards}
              onChange={updateText('awards')}
            />
            <Lines
              label="Publications"
              hint="One publication per line"
              rows={3}
              value={draft.publications}
              onChange={updateText('publications')}
            />
            <Lines
              label="Languages"
              hint="One language per line"
              rows={3}
              value={draft.languages}
              onChange={updateText('languages')}
            />
          </PageGrid>
        </EditorSection>
      </form>
      {prompt}
    </Sheet>
  );
}
