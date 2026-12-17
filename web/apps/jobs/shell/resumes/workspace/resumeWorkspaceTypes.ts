/** The studio dock's panels (`Alt+1`–`Alt+7`), grouped Edit · Improve · Tailor · Prepare · Encyclopedia · Design · History. */
export type ResumeEditorTab =
  | 'edit'
  | 'tailor'
  | 'review'
  | 'encyclopedia'
  | 'design'
  | 'history'
  | 'matches'
  | 'prepare'
  | 'meaning'
  | 'source';

/** How a new résumé comes in from the switcher: a file, or pasted profile text. */
export type ResumeAddMode = 'upload' | 'paste';
