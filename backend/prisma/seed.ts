import { PrismaClient, UserRole, UserStatus } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

async function main() {
  console.log("Seeding database with default users...");

  // Default password for all seed users
  const passwordHash = await bcrypt.hash("password123", 10);

  // Users to create
  const seedUsers = [
    {
      email: "patient@memorysaathi.org",
      fullName: "Priya Sharma",
      role: UserRole.PATIENT,
      passwordHash,
      language: "EN",
      status: UserStatus.ACTIVE,
    },
    {
      email: "caregiver@memorysaathi.org",
      fullName: "Rahul Sharma",
      role: UserRole.CAREGIVER,
      passwordHash,
      language: "EN",
      status: UserStatus.ACTIVE,
    },
    {
      email: "doctor@memorysaathi.org",
      fullName: "Dr. Deepak Varma",
      role: UserRole.DOCTOR,
      passwordHash,
      language: "EN",
      status: UserStatus.ACTIVE,
    },
    {
      email: "admin@memorysaathi.org",
      fullName: "System Admin",
      role: UserRole.ADMIN,
      passwordHash,
      language: "EN",
      status: UserStatus.ACTIVE,
    },
  ];

  for (const userData of seedUsers) {
    const user = await prisma.user.upsert({
      where: { email: userData.email },
      update: {},
      create: userData,
    });
    console.log(`Ensured user exists: ${user.email} (Role: ${user.role})`);
  }

  console.log("Seeding complete.");
}

main()
  .catch((e) => {
    console.error("Error during seeding:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
