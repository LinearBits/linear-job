import { BUSINESS_POSTS } from './businessPosts';
import { ENGINEERING_POSTS } from './engineeringPosts';
import type { JobPostTemplate } from './jobPost';
import { PLATFORM_POSTS } from './platformPosts';

export { JOB_POST_CATEGORIES, type JobPostPayload, type JobPostTemplate } from './jobPost';

/** Starter posts for roles the server lists. Each title is one the role classifier accepts. */
export const JOB_POST_TEMPLATES: readonly JobPostTemplate[] = [
  ...ENGINEERING_POSTS,
  ...PLATFORM_POSTS,
  ...BUSINESS_POSTS,
];
