import { EntityMark } from '@/shell/resume-insight/InsightText';
import { joinPresent, tidyResumeText } from '@/platform/api/resumesApi';
import type { ResumeExperience, ResumeProject } from './data/resumesApi';
import {
  resumeTargetKey,
  type ResumeEditTarget,
  type ResumeTemplateEditor,
} from './customize/editorModel';
import { InlineResumeText } from './InlineResumeText';
import type { TemplatePageLook } from './templates/templateLook';
import {
  BASE_THEME,
  editableTargetProps,
  matchesFocus,
  renderEditableXrayBadges,
  renderRichText,
  targetClass,
} from './ResumeTemplateParts';
import {
  hasResumeText,
  visibleResumeEntries,
  type IndexedResumeEntry,
} from './resumeTemplateUtils';

interface ResumeTemplateExperienceContentProps {
  visibleExperience: IndexedResumeEntry<ResumeExperience>[];
  lookEntry: TemplatePageLook['entry'];
  serifLayout: boolean;
  bulletSpacing: string;
  editor?: ResumeTemplateEditor | undefined;
  focus?: string | undefined;
  entityInteractive: boolean;
  hybridInteractive: boolean;
  interactive: boolean;
  xrayMode: boolean;
  highlight: string;
}

export function ResumeTemplateExperienceContent({
  visibleExperience,
  lookEntry,
  serifLayout,
  bulletSpacing,
  editor,
  focus,
  entityInteractive,
  hybridInteractive,
  interactive,
  xrayMode,
  highlight,
}: ResumeTemplateExperienceContentProps) {
  const t = BASE_THEME;
  return (
    <>
      {visibleExperience.map(({ item: entry, index }) => {
        const target: ResumeEditTarget = { kind: 'item', section: 'experience', index };
        const role = tidyResumeText(entry.role);
        const displayEnd =
          tidyResumeText(entry.end) ||
          (entry.current !== false && hasResumeText(entry.start) ? 'Present' : '');
        const companyLine = joinPresent([entry.company, entry.location], ' · ');
        const serifMeta = joinPresent(
          [entry.company, entry.location, joinPresent([entry.start, displayEnd], ' - ')],
          ' | ',
        );
        const bullets = visibleResumeEntries(entry.bullets ?? [], editor, (bullet) =>
          hasResumeText(bullet.text),
        );
        return (
          <div
            key={resumeTargetKey(target)}
            {...editableTargetProps(
              editor,
              target,
              `Experience · ${entry.role || entry.company || index + 1}`,
            )}
            className={
              'resume-template__entry resume-template__editable-target mb-3 break-inside-avoid' +
              targetClass(editor, target)
            }
          >
            {lookEntry === 'company-first' && !serifLayout ? (
              // Harvard: firm and place, then the role and its dates.
              <>
                <div className="resume-template__entry-line">
                  <span className={`resume-template__company resume-template__firm ${t.company}`}>
                    {editor ? (
                      <InlineResumeText
                        value={entry.company}
                        path={['experience', index, 'company']}
                        target={target}
                        label={`experience ${index + 1} company`}
                        editor={editor}
                        placeholder="Company"
                      />
                    ) : (
                      tidyResumeText(entry.company)
                    )}
                  </span>
                  <span className="resume-template__place">
                    {editor ? (
                      <InlineResumeText
                        value={entry.location ?? ''}
                        path={['experience', index, 'location']}
                        target={target}
                        label={`experience ${index + 1} location`}
                        editor={editor}
                        placeholder="Location"
                      />
                    ) : (
                      tidyResumeText(entry.location)
                    )}
                  </span>
                </div>
                <div className="resume-template__entry-line">
                  <span
                    className={`resume-template__role ${t.role}`}
                    data-entity={hybridInteractive && role ? 'title' : undefined}
                    data-entity-key={hybridInteractive && role ? role : undefined}
                  >
                    {editor ? (
                      <InlineResumeText
                        value={entry.role}
                        path={['experience', index, 'role']}
                        target={target}
                        label={`experience ${index + 1} role`}
                        editor={editor}
                        placeholder="Role"
                      />
                    ) : entityInteractive && role ? (
                      <EntityMark kind="title" entityKey={role}>
                        {role}
                      </EntityMark>
                    ) : (
                      role
                    )}
                  </span>
                  <span className={`resume-template__dates ${t.dates}`}>
                    {editor ? (
                      <>
                        <InlineResumeText
                          value={entry.start}
                          path={['experience', index, 'start']}
                          target={target}
                          label={`experience ${index + 1} start date`}
                          editor={editor}
                          placeholder="Start"
                        />
                        {' – '}
                        <InlineResumeText
                          value={entry.end}
                          path={['experience', index, 'end']}
                          target={target}
                          label={`experience ${index + 1} end date`}
                          editor={editor}
                          placeholder={entry.current ? 'Present' : 'End'}
                        />
                      </>
                    ) : (
                      joinPresent([entry.start, displayEnd], ' – ')
                    )}
                  </span>
                </div>
              </>
            ) : serifLayout ? (
              <>
                {(editor || role) && (
                  <div
                    className={`resume-template__role ${t.role}`}
                    data-entity={hybridInteractive && role ? 'title' : undefined}
                    data-entity-key={hybridInteractive && role ? role : undefined}
                  >
                    {editor ? (
                      <InlineResumeText
                        value={entry.role}
                        path={['experience', index, 'role']}
                        target={target}
                        label={`experience ${index + 1} role`}
                        editor={editor}
                        placeholder="Role"
                      />
                    ) : entityInteractive && role ? (
                      <EntityMark kind="title" entityKey={role}>
                        {role}
                      </EntityMark>
                    ) : (
                      role
                    )}
                  </div>
                )}
                {editor ? (
                  <div className={`resume-template__company ${t.company}`}>
                    <InlineResumeText
                      value={entry.company}
                      path={['experience', index, 'company']}
                      target={target}
                      label={`experience ${index + 1} company`}
                      editor={editor}
                      placeholder="Company"
                    />
                    {' | '}
                    <InlineResumeText
                      value={entry.location ?? ''}
                      path={['experience', index, 'location']}
                      target={target}
                      label={`experience ${index + 1} location`}
                      editor={editor}
                      placeholder="Location"
                    />
                    {' | '}
                    <InlineResumeText
                      value={entry.start}
                      path={['experience', index, 'start']}
                      target={target}
                      label={`experience ${index + 1} start date`}
                      editor={editor}
                      placeholder="Start"
                    />
                    {' - '}
                    <InlineResumeText
                      value={entry.end}
                      path={['experience', index, 'end']}
                      target={target}
                      label={`experience ${index + 1} end date`}
                      editor={editor}
                      placeholder={entry.current ? 'Present' : 'End'}
                    />
                  </div>
                ) : serifMeta ? (
                  <div className={`resume-template__company ${t.company}`}>{serifMeta}</div>
                ) : null}
              </>
            ) : (
              <>
                <div className="resume-template__entry-head flex justify-between items-baseline">
                  <span
                    className={`resume-template__role ${t.role}`}
                    data-entity={hybridInteractive && role ? 'title' : undefined}
                    data-entity-key={hybridInteractive && role ? role : undefined}
                  >
                    {editor ? (
                      <InlineResumeText
                        value={entry.role}
                        path={['experience', index, 'role']}
                        target={target}
                        label={`experience ${index + 1} role`}
                        editor={editor}
                        placeholder="Role"
                      />
                    ) : entityInteractive && role ? (
                      <EntityMark kind="title" entityKey={role}>
                        {role}
                      </EntityMark>
                    ) : (
                      role
                    )}
                  </span>
                  <span className={`resume-template__dates ${t.dates}`}>
                    {editor ? (
                      <>
                        <InlineResumeText
                          value={entry.start}
                          path={['experience', index, 'start']}
                          target={target}
                          label={`experience ${index + 1} start date`}
                          editor={editor}
                          placeholder="Start"
                        />
                        {' – '}
                        <InlineResumeText
                          value={entry.end}
                          path={['experience', index, 'end']}
                          target={target}
                          label={`experience ${index + 1} end date`}
                          editor={editor}
                          placeholder={entry.current ? 'Present' : 'End'}
                        />
                      </>
                    ) : (
                      joinPresent([entry.start, displayEnd], ' – ')
                    )}
                  </span>
                </div>
                {editor ? (
                  <div className={`resume-template__company ${t.company}`}>
                    <InlineResumeText
                      value={entry.company}
                      path={['experience', index, 'company']}
                      target={target}
                      label={`experience ${index + 1} company`}
                      editor={editor}
                      placeholder="Company"
                    />
                    {' · '}
                    <InlineResumeText
                      value={entry.location ?? ''}
                      path={['experience', index, 'location']}
                      target={target}
                      label={`experience ${index + 1} location`}
                      editor={editor}
                      placeholder="Location"
                    />
                  </div>
                ) : companyLine ? (
                  <div className={`resume-template__company ${t.company}`}>{companyLine}</div>
                ) : null}
              </>
            )}
            {bullets.length > 0 && (
              <ul
                className={`resume-template__bullets mt-1 list-disc pl-5 text-sm ${bulletSpacing}`}
              >
                {bullets.map(({ item: bullet, index: bulletIndex }) => {
                  const bulletTarget: ResumeEditTarget = {
                    kind: 'bullet',
                    section: 'experience',
                    index,
                    bulletIndex,
                  };
                  return (
                    <li
                      key={resumeTargetKey(bulletTarget)}
                      {...editableTargetProps(
                        editor,
                        bulletTarget,
                        `Experience bullet ${bulletIndex + 1}`,
                      )}
                      className={`resume-template__editable-target ${matchesFocus(bullet.tags, bullet.text, focus) ? highlight : ''}${targetClass(editor, bulletTarget)}`}
                    >
                      {editor ? (
                        <>
                          <InlineResumeText
                            value={bullet.text}
                            path={['experience', index, 'bullets', bulletIndex, 'text']}
                            target={bulletTarget}
                            label={`experience bullet ${bulletIndex + 1}`}
                            editor={editor}
                            multiline
                            placeholder="Achievement"
                          />
                          {renderEditableXrayBadges(bullet.text, xrayMode, interactive)}
                        </>
                      ) : (
                        renderRichText(bullet.text, entityInteractive, xrayMode)
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </>
  );
}

interface ResumeTemplateProjectsContentProps {
  visibleProjects: IndexedResumeEntry<ResumeProject>[];
  serifLayout: boolean;
  bulletSpacing: string;
  editor?: ResumeTemplateEditor | undefined;
  focus?: string | undefined;
  entityInteractive: boolean;
  interactive: boolean;
  xrayMode: boolean;
  highlight: string;
}

export function ResumeTemplateProjectsContent({
  visibleProjects,
  serifLayout,
  bulletSpacing,
  editor,
  focus,
  entityInteractive,
  interactive,
  xrayMode,
  highlight,
}: ResumeTemplateProjectsContentProps) {
  const t = BASE_THEME;
  return (
    <>
      {visibleProjects.map(({ item: project, index }) => {
        const target: ResumeEditTarget = { kind: 'item', section: 'projects', index };
        const projectLink = tidyResumeText(project.link);
        const projectName = tidyResumeText(project.name);
        const projectRole = tidyResumeText(project.role);
        const projectTags = (project.tags ?? []).map(tidyResumeText).filter(Boolean);
        const projectMeta = serifLayout
          ? joinPresent([projectLink, projectTags.join(', ')], ' | ')
          : projectLink;
        const roleSeparator = serifLayout ? ' | ' : ' · ';
        const bullets = visibleResumeEntries(project.bullets ?? [], editor, (bullet) =>
          hasResumeText(bullet.text),
        );
        return (
          <div
            key={resumeTargetKey(target)}
            {...editableTargetProps(editor, target, `Project · ${project.name || index + 1}`)}
            className={
              'resume-template__entry resume-template__editable-target mb-2 break-inside-avoid' +
              targetClass(editor, target)
            }
          >
            <div className={`resume-template__project-name ${t.role}`}>
              {editor ? (
                <>
                  <InlineResumeText
                    value={project.name}
                    path={['projects', index, 'name']}
                    target={target}
                    label={`project ${index + 1} name`}
                    editor={editor}
                    placeholder="Project name"
                  />
                  <span
                    className={`resume-template__project-role${serifLayout ? '' : ' font-normal'}`}
                  >
                    {roleSeparator}
                    <InlineResumeText
                      value={project.role ?? ''}
                      path={['projects', index, 'role']}
                      target={target}
                      label={`project ${index + 1} role`}
                      editor={editor}
                      placeholder="Role"
                    />
                  </span>
                </>
              ) : (
                <>
                  {projectName}
                  {projectRole ? (
                    <span
                      className={`resume-template__project-role${serifLayout ? '' : ' font-normal'}`}
                    >
                      {projectName ? roleSeparator : null}
                      {projectRole}
                    </span>
                  ) : null}
                </>
              )}
            </div>
            {(editor || projectMeta) && (
              <div className={`resume-template__dates ${t.dates}`}>
                {editor ? (
                  <>
                    <InlineResumeText
                      value={project.link ?? ''}
                      path={['projects', index, 'link']}
                      target={target}
                      label={`project ${index + 1} link`}
                      editor={editor}
                      placeholder="Project link"
                    />
                    {serifLayout && projectTags.length > 0 ? ` | ${projectTags.join(', ')}` : null}
                  </>
                ) : (
                  projectMeta
                )}
              </div>
            )}
            {bullets.length > 0 && (
              <ul
                className={`resume-template__bullets mt-0.5 list-disc pl-5 text-sm ${bulletSpacing}`}
              >
                {bullets.map(({ item: bullet, index: bulletIndex }) => {
                  const bulletTarget: ResumeEditTarget = {
                    kind: 'bullet',
                    section: 'projects',
                    index,
                    bulletIndex,
                  };
                  return (
                    <li
                      key={resumeTargetKey(bulletTarget)}
                      {...editableTargetProps(
                        editor,
                        bulletTarget,
                        `Project bullet ${bulletIndex + 1}`,
                      )}
                      className={`resume-template__editable-target ${matchesFocus(bullet.tags, bullet.text, focus) ? highlight : ''}${targetClass(editor, bulletTarget)}`}
                    >
                      {editor ? (
                        <>
                          <InlineResumeText
                            value={bullet.text}
                            path={['projects', index, 'bullets', bulletIndex, 'text']}
                            target={bulletTarget}
                            label={`project bullet ${bulletIndex + 1}`}
                            editor={editor}
                            multiline
                            placeholder="Project achievement"
                          />
                          {renderEditableXrayBadges(bullet.text, xrayMode, interactive)}
                        </>
                      ) : (
                        renderRichText(bullet.text, entityInteractive, xrayMode)
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </>
  );
}
