import type { ReactNode } from 'react';
import { PageKitProvider } from '@linearbits/sdk/ui';
import { JobsScrollFrame } from '@jobs/shell/layout/JobsSectionFrame';
import { resumeParserPageKitHost } from './pageKitHost';
import './pageKit.css';

/** The parser's screens: the Jobs scroll frame, the page kit's host, and its styles. */
export function ResumeParserRoot({ children }: { readonly children: ReactNode }) {
  return (
    <JobsScrollFrame width="wide" className="bg-studio">
      <PageKitProvider value={resumeParserPageKitHost}>
        <div className="jobs-resume-parser">{children}</div>
      </PageKitProvider>
    </JobsScrollFrame>
  );
}
