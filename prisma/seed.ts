import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const roles = [
    {
      name: 'ADMIN',
      description: 'Administrator role with full permissions',
    },
    {
      name: 'USER',
      description: 'Standard user role with default permissions',
    },
  ];

  console.log('Start seeding default roles...');

  for (const role of roles) {
    const upsertedRole = await prisma.role.upsert({
      where: { name: role.name },
      update: {}, // Không thay đổi gì nếu role đã tồn tại
      create: {
        name: role.name,
        description: role.description,
      },
    });
    console.log(`Upserted role: ${upsertedRole.name}`);
  }

  console.log('Seeding finished.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
