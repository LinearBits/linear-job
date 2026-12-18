import type { ReactNode } from 'react';
import { PageKitProvider } from '@linearbits/sdk/ui';
import { JobsScrollFrame } from '@jobs/shell/layout/JobsSectionFrame';
import { resumeParserPageKitHost } from './pageKitHost';
import './pageKit.css';

/** The parser's screens: the Jobs scroll frame, the page kit's host, and its styles. */
export function ResumeParserRoot({
  children,
  embedded = false,
}: {
  readonly children: ReactNode;
  readonly embedded?: boolean;
}) {
  const inner = (
    <PageKitProvider value={resumeParserPageKitHost}>
      <div className="jobs-resume-parser">{children}</div>
    </PageKitProvider>
  );
  if (embedded) return inner;
  return (
    <JobsScrollFrame width="wide" className="bg-studio">
      {inner}
    </JobsScrollFrame>
  );
}
