import type { Request, Response } from "express";
import { asyncHandler } from "../utils/asyncHandler.js";
import { login, register } from "../services/auth.service.js";
import type { AuthRequest } from "../middleware/auth.js";

export const registerUser = asyncHandler(async (req: Request, res: Response) => {
  const result = await register(req.body);
  res.status(201).json({ success: true, data: result });
});

export const loginUser = asyncHandler(async (req: Request, res: Response) => {
  const result = await login(req.body.email, req.body.password);
  res.status(200).json({ success: true, data: result });
});

export const getCurrentUser = asyncHandler(async (req: AuthRequest, res: Response) => {
  res.status(200).json({ success: true, data: { user: req.user } });
});

export const logoutUser = asyncHandler(async (_req: AuthRequest, res: Response) => {
  res.status(204).send();
});
