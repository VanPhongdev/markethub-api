import {
  Injectable,
  ConflictException,
  NotFoundException,
  UnauthorizedException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import * as bcrypt from 'bcryptjs';
import { UserEntity } from './entities/user.entity';
import { Prisma } from '@prisma/client';
import { OtpService } from '../otp/otp.service';
import { OtpType } from '../otp/enums/otp-type.enum';

@Injectable()
export class UsersService {
  constructor(
    private prisma: PrismaService,
    private readonly otpService: OtpService,
  ) {}

  async create(dto: CreateUserDto, options?: { isEmailVerified?: boolean }) {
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

    const isEmailVerified = options?.isEmailVerified ?? true;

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
        isEmailVerified,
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

  async findAll(page = 1, limit = 20) {
    // Chỉ lấy những user chưa bị xóa mềm
    const users = await this.prisma.user.findMany({
      skip: (page - 1) * limit,
      take: limit,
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

    // 2. Nếu cập nhật email, kiểm tra trùng lặp và reset xác thực
    const isEmailChanging = dto.email && dto.email !== user.email;
    if (isEmailChanging) {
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
      // Reset xác thực email khi admin thay đổi email — bắt buộc re-verify
      ...(isEmailChanging ? { isEmailVerified: false } : {}),
    };

    // 4. Thực hiện toàn bộ cập nhật trong một Transaction
    const result = await this.prisma.$transaction(async (tx) => {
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

    // 5. Nếu thay đổi email, tự động gửi OTP xác thực đến email mới
    if (isEmailChanging && dto.email) {
      await this.otpService.sendOtp(dto.email, OtpType.VERIFY_EMAIL);
    }

    return result;
  }

  async updatePassword(
    userId: string,
    newPassword: string,
    tx?: Prisma.TransactionClient,
  ) {
    const prismaClient = tx || this.prisma;
    const hashedPassword = await bcrypt.hash(newPassword, 10);
    return prismaClient.user.update({
      where: { id: userId },
      data: { passwordHash: hashedPassword },
    });
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    if (dto.newPassword !== dto.confirmPassword) {
      throw new BadRequestException('Xác nhận mật khẩu không khớp');
    }

    // Lấy passwordHash hiện tại để xác thực
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { passwordHash: true },
    });

    if (!user) {
      throw new NotFoundException('Không tìm thấy người dùng');
    }

    // Xác thực mật khẩu hiện tại trước khi cho phép đổi
    const isCurrentPasswordValid = await bcrypt.compare(
      dto.currentPassword,
      user.passwordHash,
    );
    if (!isCurrentPasswordValid) {
      throw new UnauthorizedException('Mật khẩu hiện tại không chính xác');
    }

    await this.updatePassword(userId, dto.newPassword);

    // Thu hồi toàn bộ refresh token cũ của user để đảm bảo an toàn bảo mật
    await this.prisma.refreshToken.updateMany({
      where: { userId },
      data: { revokedAt: new Date() },
    });

    return { success: true, message: 'Đổi mật khẩu thành công' };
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
