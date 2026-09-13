import type { Response } from "express";
import type { AuthRequest } from "../middleware/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import * as aiService from "../services/ai.service.js";

export const generateQuestions = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { patientId } = req.params;
  const { activityKey, difficulty, language, count } = req.body;

  const questions = await aiService.generateGameQuestions({
    patientId,
    activityKey,
    difficulty,
    language,
    count,
  });

  res.status(200).json({
    success: true,
    data: {
      patientId,
      activityKey,
      count: questions.length,
      questions,
    },
  });
});

export const chat = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { message, role, language, history } = req.body;
  const patientId = req.params?.patientId;

  const result = await aiService.generateChatResponse({
    patientId,
    role,
    message,
    language,
    history,
  });

  res.status(200).json({
    success: true,
    data: result,
  });
});
