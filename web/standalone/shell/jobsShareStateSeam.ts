/**
 * Host seam for building interview-room invite URLs from Linear Jobs.
 * Isolated from `jobsHostSeam` so share-state dependencies stay out of lighter chunks.
 */
export { buildInterviewInviteUrl } from '../store/navigation/shareState';
