import { createContext } from 'react';

/**
 * True inside the Pipeline layout: a page there shares its section bar and
 * scroll frame, so it renders only its own command row and body.
 */
export const InPipelineLayout = createContext(false);
