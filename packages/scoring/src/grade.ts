/** Letter grades from best to worst (PLAN.md section 12.4). */
export const GRADES = ['A', 'B', 'C', 'D', 'F'] as const;
export type Grade = (typeof GRADES)[number];
