import prisma from "../config/prisma.js";
import type { Prisma } from "@prisma/client";
import { AppError } from "../utils/errors.js";

type QuestionCreateInput = Omit<Prisma.ActivityQuestionUncheckedCreateInput, "activityId">;
export async function createActivity(input: Prisma.ActivityCreateInput) { return prisma.activity.create({ data: input }); }
export async function listActivities() { return prisma.activity.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }); }
export async function getActivity(id: string) {
  const activity = await prisma.activity.findUnique({ where: { id } });
  if (!activity) throw AppError.notFound("Activity not found");
  return activity;
}
export async function updateActivity(id: string, input: Prisma.ActivityUpdateInput) { await getActivity(id); return prisma.activity.update({ where: { id }, data: input }); }
export async function deactivateActivity(id: string) { return updateActivity(id, { isActive: false }); }
export async function createQuestion(activityId: string, input: QuestionCreateInput) { await getActivity(activityId); return prisma.activityQuestion.create({ data: { ...input, activityId } }); }
export async function listQuestions(activityId: string) { await getActivity(activityId); return prisma.activityQuestion.findMany({ where: { activityId }, orderBy: { order: "asc" } }); }
async function getQuestion(activityId: string, id: string) { const question = await prisma.activityQuestion.findFirst({ where: { id, activityId } }); if (!question) throw AppError.notFound("Activity content not found"); return question; }
export async function updateQuestion(activityId: string, id: string, input: Prisma.ActivityQuestionUpdateInput) { await getQuestion(activityId, id); return prisma.activityQuestion.update({ where: { id }, data: input }); }
export async function deleteQuestion(activityId: string, id: string): Promise<void> { await getQuestion(activityId, id); await prisma.activityQuestion.delete({ where: { id } }); }
