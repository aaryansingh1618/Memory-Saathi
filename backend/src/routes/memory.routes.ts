import { Router } from "express";
import { createMemory, deleteMemory, getMemory, listMemories, updateMemory } from "../controllers/memory.controller.js";
import { authenticate, authorizePatientAccess, requireRoles } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { createMemorySchema, memoryParamsSchema, patientParamsSchema, updateMemorySchema } from "../validation/memory.js";

export const memoryRouter = Router({ mergeParams: true });
memoryRouter.use(authenticate, authorizePatientAccess());
memoryRouter.get("/", validate(patientParamsSchema), requireRoles("PATIENT", "CAREGIVER", "ADMIN"), listMemories);
memoryRouter.post("/", validate(createMemorySchema), requireRoles("CAREGIVER", "ADMIN"), createMemory);
memoryRouter.get("/:memoryId", validate(memoryParamsSchema), requireRoles("PATIENT", "CAREGIVER", "ADMIN"), getMemory);
memoryRouter.patch("/:memoryId", validate(updateMemorySchema), requireRoles("CAREGIVER", "ADMIN"), updateMemory);
memoryRouter.delete("/:memoryId", validate(memoryParamsSchema), requireRoles("CAREGIVER", "ADMIN"), deleteMemory);
