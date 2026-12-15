import type { SystemPurposeData } from '../../data';

/**
 * Custom, deployment-specific personas (additive, merge-survivable structure).
 *
 * Upstream built-in personas live in `src/data.ts` (`SystemPurposes`). To avoid editing that
 * large object on every upstream merge, custom personas are declared here and spread into
 * `SystemPurposes` (and their ids are unioned into `SystemPurposeId`) from `src/data.ts`.
 *
 * To add a persona: add an entry below with a unique key (that key becomes its `SystemPurposeId`).
 * No other file needs to change - the UI (persona selector, sidebar, chat store) discovers it
 * from `SystemPurposes` automatically.
 */
export const CustomSystemPurposes = {
  // Example (uncomment and edit to add a persona):
  // DiscoveryAnalyst: {
  //   title: 'Discovery Analyst',
  //   description: 'Researches and structures findings',
  //   systemMessage: 'You are a rigorous research analyst...\nCurrent date: {{Today}}',
  //   symbol: '🔎',
  //   examples: ['summarize this source', 'compare two models'],
  // },
} as const satisfies Record<string, SystemPurposeData>;

export type CustomSystemPurposeId = keyof typeof CustomSystemPurposes;
