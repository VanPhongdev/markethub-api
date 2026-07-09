import {
  Injectable,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import * as bcrypt from 'bcryptjs';
import { UserEntity } from './entities/user.entity';
import { Prisma } from '@prisma/client';

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService) { }

  async create(dto: CreateUserDto) {
    // 1. Kiểm tra xem Email đã tồn tại chưa
    const existingUser = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    if (existingUser) {
      throw new ConflictException('Email đã tồn tại!');
    }

    // 2. Mã hóa mật khẩu
    const hashedPassword = await bcrypt.hash(dto.password, 10);

    // 3. Chuẩn bị danh sách vai trò (mặc định là CUSTOMER nếu không truyền)
    const rolesToConnect =
      dto.roleNames && dto.roleNames.length > 0 ? dto.roleNames : ['CUSTOMER'];

    // 4. Tạo tài khoản
    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        passwordHash: hashedPassword,
        fullName: dto.fullName,
        bio: dto.bio,
        gender: dto.gender,
        birthday: dto.birthday ? new Date(dto.birthday) : null,
        status: dto.status || 'ACTIVE',
        isEmailVerified: true,
        roles: {
          create: rolesToConnect.map((roleName) => ({
            role: {
              connect: { name: roleName },
            },
          })),
        },
      },
      include: {
        roles: {
          include: {
            role: true,
          },
        },
      },
    });

    // 5. Loại bỏ mật khẩu trước khi trả về
    return new UserEntity(user);
  }

  async findAll() {
    // Chỉ lấy những user chưa bị xóa mềm
    const users = await this.prisma.user.findMany({
      where: { deletedAt: null },
      include: {
        roles: {
          include: {
            role: true,
          },
        },
      },
    });

    return users.map((user) => {
      return new UserEntity(user);
    });
  }

  async findOne(id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      include: {
        roles: {
          include: {
            role: true,
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException(`Không tìm thấy người dùng`);
    }

    return new UserEntity(user);
  }

  async findPublicProfile(id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      select: {
        id: true,
        fullName: true,
        bio: true,
      },
    });

    if (!user) {
      throw new NotFoundException(`Không tìm thấy người dùng`);
    }

    return user;
  }

  async update(id: string, dto: UpdateUserDto) {
    // 1. Kiểm tra sự tồn tại của User
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
    });

    if (!user) {
      throw new NotFoundException(`Không tìm thấy người dùng`);
    }

    // 2. Nếu cập nhật email, kiểm tra trùng lặp
    if (dto.email && dto.email !== user.email) {
      const existingUser = await this.prisma.user.findUnique({
        where: { email: dto.email },
      });
      if (existingUser) {
        throw new ConflictException('Email đã được sử dụng bởi tài khoản khác');
      }
    }

    const updateData: Prisma.UserUpdateInput = {
      email: dto.email,
      fullName: dto.fullName,
      bio: dto.bio,
      gender: dto.gender,
      birthday: dto.birthday ? new Date(dto.birthday) : undefined,
      status: dto.status,
    };

    // 3. Nếu có cập nhật mật khẩu thì hash
    if (dto.password) {
      updateData.passwordHash = await bcrypt.hash(dto.password, 10);
    }

    // 4. Thực hiện toàn bộ cập nhật trong một Transaction
    return this.prisma.$transaction(async (tx) => {
      const roleNames = dto.roleNames;
      if (roleNames && roleNames.length > 0) {
        await tx.userRole.deleteMany({
          where: { userId: id },
        });

        await tx.user.update({
          where: { id },
          data: {
            roles: {
              create: roleNames.map((roleName) => ({
                role: {
                  connect: { name: roleName },
                },
              })),
            },
          },
        });
      }

      // 5. Cập nhật thông tin trong transaction
      const updatedUser = await tx.user.update({
        where: { id },
        data: updateData,
        include: {
          roles: {
            include: {
              role: true,
            },
          },
        },
      });

      return new UserEntity(updatedUser);
    });
  }

  async remove(id: string) {
    // Kiểm tra sự tồn tại trước khi xóa
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
    });

    if (!user) {
      throw new NotFoundException(`Không tìm thấy người dùng`);
    }

    // Thực hiện xóa mềm (Soft Delete) và giải phóng email duy nhất
    await this.prisma.user.update({
      where: { id },
      data: {
        deletedAt: new Date(),
        status: 'BLOCKED',
        email: `${user.email}_deleted_${Date.now()}`,
      },
    });

    return { success: true, message: `Đã xóa thành công người dùng` };
  }
}
