import { FolderPlan, LineRow, folderButtons, folderQuestion } from './folderRun';

/** The one button of a part that is not the last (the run is chosen on the last part). */
export const NEXT = 'Next';

/** One question of the folder run: its text and its buttons. */
export interface FolderPage {
  readonly text: string;
  readonly buttons: readonly string[];
}

/** STUB (red phase): today's behaviour, one question and no pages. */
export function fitRows(_folderName: string, plan: FolderPlan, _isNew: (row: LineRow) => boolean): FolderPlan {
  return plan;
}

/** STUB (red phase): today's behaviour, one question and no pages. */
export function folderPages(folderName: string, plan: FolderPlan, isNew: (row: LineRow) => boolean): readonly FolderPage[] {
  return [{ text: folderQuestion(folderName, plan, isNew), buttons: folderButtons(plan) }];
}
