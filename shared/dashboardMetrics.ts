import { z } from "zod";

/** Bucket labels for average generation time donut (matches UI order). */
export const generationTimeBucketSchema = z.enum(["PRD", "Epic", "Stories"]);
export type GenerationTimeBucket = z.infer<typeof generationTimeBucketSchema>;

export const dashboardMetricsSummarySchema = z.object({
  avgPrdQualityPercent: z.number().nullable(),
  avgStoryQuality: z.number().nullable(),
  lowestStoryQuality: z.number().nullable(),
  avgUsGovernanceScore: z.number().nullable(),
  usGovernanceRatingLabel: z.string().nullable(),
  projectCount: z.number(),
  userStoriesCount: z.number(),
});

export const dashboardMetricsHilSchema = z.object({
  prdEdits: z.number(),
  epicEdits: z.number(),
  usEdits: z.number(),
  testCaseEdits: z.number(),
});

export const dashboardMetricsGenerationSchema = z.object({
  bucket: generationTimeBucketSchema,
  avgSeconds: z.number().nullable(),
});

export const dashboardMetricsStoryTypeSchema = z.object({
  storyType: z.string(),
  avgQuality: z.number(),
});

export const dashboardMetricsAutomationSchema = z.object({
  automatedPercent: z.number().nullable(),
  hilPercent: z.number().nullable(),
});

/** End-user Jira-step feedback (`projects.user_feedback_*`), averaged for the filter. */
export const dashboardMetricsFeedbackSchema = z.object({
  averageRating: z.number().nullable(),
  recentComments: z.array(z.string()),
});

export const dashboardMetricsResponseSchema = z.object({
  summary: dashboardMetricsSummarySchema,
  hil: dashboardMetricsHilSchema,
  generationTime: z.array(dashboardMetricsGenerationSchema),
  storyQualityByType: z.array(dashboardMetricsStoryTypeSchema),
  automation: dashboardMetricsAutomationSchema,
  productivityMultiplier: z.number().nullable(),
  feedback: dashboardMetricsFeedbackSchema,
});

export type DashboardMetricsResponse = z.infer<typeof dashboardMetricsResponseSchema>;
