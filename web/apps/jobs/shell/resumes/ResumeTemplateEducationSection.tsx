import { joinPresent, tidyResumeText } from '@/platform/api/resumesApi';
import type { ResumeEducation } from './data/resumesApi';
import {
  resumeTargetKey,
  type ResumeEditTarget,
  type ResumeTemplateEditor,
} from './customize/editorModel';
import { InlineResumeText } from './InlineResumeText';
import type { TemplatePageLook } from './templates/templateLook';
import { BASE_THEME, editableTargetProps, targetClass } from './ResumeTemplateParts';
import { hasResumeText, type IndexedResumeEntry } from './resumeTemplateUtils';

interface ResumeTemplateEducationContentProps {
  visibleEducation: IndexedResumeEntry<ResumeEducation>[];
  lookEntry: TemplatePageLook['entry'];
  serifLayout: boolean;
  editor?: ResumeTemplateEditor | undefined;
}

export function ResumeTemplateEducationContent({
  visibleEducation,
  lookEntry,
  serifLayout,
  editor,
}: ResumeTemplateEducationContentProps) {
  const t = BASE_THEME;
  return (
    <>
      {visibleEducation.map(({ item, index }) => {
        const target: ResumeEditTarget = { kind: 'item', section: 'education', index };
        const educationMeta = joinPresent(
          [joinPresent([item.start, item.end], ' – '), item.details, item.location],
          ' · ',
        );
        const degree = tidyResumeText(item.degree);
        const serifRest = joinPresent(
          [item.school, item.location, joinPresent([item.start, item.end], ' - ')],
          ' | ',
        );
        return (
          <div
            key={resumeTargetKey(target)}
            {...editableTargetProps(
              editor,
              target,
              `Education · ${item.degree || item.school || index + 1}`,
            )}
            className={
              `resume-template__entry resume-template__editable-target ${serifLayout ? 'mb-1' : 'mb-2'} text-sm break-inside-avoid` +
              targetClass(editor, target)
            }
          >
            {lookEntry === 'company-first' && !serifLayout ? (
              // Harvard: the school and its place, then the degree and dates.
              <>
                <div className="resume-template__entry-line">
                  <span className={`resume-template__company resume-template__firm ${t.company}`}>
                    {editor ? (
                      <InlineResumeText
                        value={item.school}
                        path={['education', index, 'school']}
                        target={target}
                        label={`education ${index + 1} school`}
                        editor={editor}
                        placeholder="School"
                      />
                    ) : (
                      tidyResumeText(item.school)
                    )}
                  </span>
                  <span className="resume-template__place">
                    {editor ? (
                      <InlineResumeText
                        value={item.location ?? ''}
                        path={['education', index, 'location']}
                        target={target}
                        label={`education ${index + 1} location`}
                        editor={editor}
                        placeholder="Location"
                      />
                    ) : (
                      tidyResumeText(item.location)
                    )}
                  </span>
                </div>
                <div className="resume-template__entry-line">
                  <span className={`resume-template__role ${t.role}`}>
                    {editor ? (
                      <InlineResumeText
                        value={item.degree}
                        path={['education', index, 'degree']}
                        target={target}
                        label={`education ${index + 1} degree`}
                        editor={editor}
                        placeholder="Degree"
                      />
                    ) : (
                      degree
                    )}
                  </span>
                  <span className={`resume-template__dates ${t.dates}`}>
                    {editor ? (
                      <>
                        <InlineResumeText
                          value={item.start}
                          path={['education', index, 'start']}
                          target={target}
                          label={`education ${index + 1} start date`}
                          editor={editor}
                          placeholder="Start"
                        />
                        {' – '}
                        <InlineResumeText
                          value={item.end}
                          path={['education', index, 'end']}
                          target={target}
                          label={`education ${index + 1} end date`}
                          editor={editor}
                          placeholder="End"
                        />
                      </>
                    ) : (
                      joinPresent([item.start, item.end], ' - ')
                    )}
                  </span>
                </div>
                {editor || hasResumeText(item.details) ? (
                  <div className={`resume-template__dates ${t.dates}`}>
                    {editor ? (
                      <InlineResumeText
                        value={item.details}
                        path={['education', index, 'details']}
                        target={target}
                        label={`education ${index + 1} details`}
                        editor={editor}
                        placeholder="Details"
                      />
                    ) : (
                      tidyResumeText(item.details)
                    )}
                  </div>
                ) : null}
              </>
            ) : serifLayout ? (
              <>
                <p className="resume-template__education-line">
                  {editor ? (
                    <>
                      <strong className="resume-template__education-degree">
                        <InlineResumeText
                          value={item.degree}
                          path={['education', index, 'degree']}
                          target={target}
                          label={`education ${index + 1} degree`}
                          editor={editor}
                          placeholder="Degree"
                        />
                      </strong>
                      {' | '}
                      <InlineResumeText
                        value={item.school}
                        path={['education', index, 'school']}
                        target={target}
                        label={`education ${index + 1} school`}
                        editor={editor}
                        placeholder="School"
                      />
                      {' | '}
                      <InlineResumeText
                        value={item.location ?? ''}
                        path={['education', index, 'location']}
                        target={target}
                        label={`education ${index + 1} location`}
                        editor={editor}
                        placeholder="Location"
                      />
                      {' | '}
                      {hasResumeText(item.start) ? (
                        <>
                          <InlineResumeText
                            value={item.start}
                            path={['education', index, 'start']}
                            target={target}
                            label={`education ${index + 1} start date`}
                            editor={editor}
                            placeholder="Start"
                          />
                          {' - '}
                        </>
                      ) : null}
                      <InlineResumeText
                        value={item.end}
                        path={['education', index, 'end']}
                        target={target}
                        label={`education ${index + 1} end date`}
                        editor={editor}
                        placeholder="Year"
                      />
                    </>
                  ) : (
                    <>
                      {degree ? (
                        <strong className="resume-template__education-degree">{degree}</strong>
                      ) : null}
                      {degree && serifRest ? ' | ' : null}
                      {serifRest}
                    </>
                  )}
                </p>
                {hasResumeText(item.details) ? (
                  <div className={`resume-template__dates ${t.dates}`}>
                    {editor ? (
                      <InlineResumeText
                        value={item.details}
                        path={['education', index, 'details']}
                        target={target}
                        label={`education ${index + 1} details`}
                        editor={editor}
                        placeholder="Details"
                      />
                    ) : (
                      tidyResumeText(item.details)
                    )}
                  </div>
                ) : null}
              </>
            ) : (
              <>
                <div className={`resume-template__education-title ${t.role}`}>
                  {editor ? (
                    <>
                      <InlineResumeText
                        value={item.degree}
                        path={['education', index, 'degree']}
                        target={target}
                        label={`education ${index + 1} degree`}
                        editor={editor}
                        placeholder="Degree"
                      />
                      {' — '}
                      <InlineResumeText
                        value={item.school}
                        path={['education', index, 'school']}
                        target={target}
                        label={`education ${index + 1} school`}
                        editor={editor}
                        placeholder="School"
                      />
                    </>
                  ) : (
                    joinPresent([item.degree, item.school], ' — ')
                  )}
                </div>
                {editor ? (
                  <div className={`resume-template__dates ${t.dates}`}>
                    <InlineResumeText
                      value={item.start}
                      path={['education', index, 'start']}
                      target={target}
                      label={`education ${index + 1} start date`}
                      editor={editor}
                      placeholder="Start"
                    />
                    {' – '}
                    <InlineResumeText
                      value={item.end}
                      path={['education', index, 'end']}
                      target={target}
                      label={`education ${index + 1} end date`}
                      editor={editor}
                      placeholder="End"
                    />
                    {' · '}
                    <InlineResumeText
                      value={item.details}
                      path={['education', index, 'details']}
                      target={target}
                      label={`education ${index + 1} details`}
                      editor={editor}
                      placeholder="Details"
                    />
                    {' · '}
                    <InlineResumeText
                      value={item.location ?? ''}
                      path={['education', index, 'location']}
                      target={target}
                      label={`education ${index + 1} location`}
                      editor={editor}
                      placeholder="Location"
                    />
                  </div>
                ) : educationMeta ? (
                  <div className={`resume-template__dates ${t.dates}`}>{educationMeta}</div>
                ) : null}
              </>
            )}
          </div>
        );
      })}
    </>
  );
}
