import type { Response } from "express";
import type { AuthRequest } from "../middleware/auth.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import * as memories from "../services/memory.service.js";

export const createMemory = asyncHandler(async (req: AuthRequest, res: Response) => { const memory = await memories.createMemory(req.params.patientId, req.user!.id, req.body); res.status(201).json({ success: true, data: { memory } }); });
export const listMemories = asyncHandler(async (req: AuthRequest, res: Response) => { const memoriesList = await memories.listMemories(req.params.patientId); res.json({ success: true, data: { memories: memoriesList } }); });
export const getMemory = asyncHandler(async (req: AuthRequest, res: Response) => { const memory = await memories.getMemory(req.params.patientId, req.params.memoryId); res.json({ success: true, data: { memory } }); });
export const updateMemory = asyncHandler(async (req: AuthRequest, res: Response) => { const memory = await memories.updateMemory(req.params.patientId, req.params.memoryId, req.body); res.json({ success: true, data: { memory } }); });
export const deleteMemory = asyncHandler(async (req: AuthRequest, res: Response) => { await memories.deleteMemory(req.params.patientId, req.params.memoryId); res.status(204).send(); });
