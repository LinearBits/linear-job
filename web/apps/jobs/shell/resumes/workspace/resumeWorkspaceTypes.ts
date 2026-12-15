/** The studio dock's panels (`Alt+1`–`Alt+9`), grouped Write · Improve · Target · Look · File. */
export type ResumeEditorTab =
  | 'edit'
  | 'tailor'
  | 'review'
  | 'design'
  | 'history'
  | 'matches'
  | 'prepare'
  | 'meaning'
  | 'source';

/** How a new résumé comes in from the switcher: a file, or pasted profile text. */
export type ResumeAddMode = 'upload' | 'paste';
