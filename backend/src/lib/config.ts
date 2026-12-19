export const TABLE_NAME = process.env.TABLE_NAME ?? 'WarmthGrid';
export const DRIVE_ID = process.env.DRIVE_ID ?? 'demo';
/** How long a volunteer's claim is protected before someone else may take it over. */
export const HOLD_MINUTES = Number(process.env.HOLD_MINUTES ?? 30);
/** Largest single run one volunteer is asked to carry. */
export const MAX_PER_TASK = Number(process.env.MAX_PER_TASK ?? 30);
