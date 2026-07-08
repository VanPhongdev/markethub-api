import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const roles = [
    {
      name: 'ADMIN',
      description: 'Quản trị viên với toàn quyền quản lý',
    },
    {
      name: 'CUSTOMER',
      description: 'Khách hàng',
    },
    {
      name: 'SELLER',
      description: 'Người bán hàng',
    },
  ];

  console.log('Bắt đầu khởi tạo roles...');

  for (const role of roles) {
    const upsertedRole = await prisma.role.upsert({
      where: { name: role.name },
      update: {}, // Không thay đổi gì nếu role đã tồn tại
      create: {
        name: role.name,
        description: role.description,
      },
    });
    console.log(`Khởi tạo roles: ${upsertedRole.name}`);
  }

  console.log('Kết thúc khởi tạo roles');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
