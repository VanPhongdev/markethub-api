import {
  Injectable,
  UnauthorizedException,
  ForbiddenException,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { Gender } from '@prisma/client';
import { OtpType } from '../otp/enums/otp-type.enum';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { OtpService } from '../otp/otp.service';
import { VerifyEmailDto } from './dto/verify-email.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { RedisService } from '../redis/redis.service';
import { UsersService } from '../users/users.service';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly otpService: OtpService,
    private readonly redisService: RedisService,
    private readonly usersService: UsersService,
  ) {}

  // Mã hóa một chuỗi sử dụng SHA-256 (hàm băm đơn trị để tìm kiếm trong DB qua chỉ mục @unique)
  private hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  async register(dto: RegisterDto) {
    // 1. Kiểm tra xác nhận mật khẩu trước khi gọi UsersService
    if (dto.password !== dto.confirmPassword) {
      throw new BadRequestException('Xác nhận mật khẩu không khớp');
    }

    // 2. Tạo tài khoản thông qua UsersService
    const user = await this.usersService.create(
      {
        email: dto.email,
        password: dto.password,
        fullName: dto.name,
        gender: dto.gender as Gender,
        birthday: dto.birthday,
        roleNames: ['CUSTOMER'],
      },
      { isEmailVerified: false },
    );

    // 3. Tạo mã OTP xác thực email mới và lưu vào Redis
    await this.otpService.sendOtp(dto.email, OtpType.VERIFY_EMAIL);

    return {
      user,
      message:
        'Đăng ký tài khoản thành công. Vui lòng kiểm tra hòm thư để nhận mã xác thực OTP.',
    };
  }

  async login(dto: LoginDto) {
    // 1. Tìm người dùng theo Email kèm vai trò (Roles)
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      include: {
        roles: {
          include: {
            role: true,
          },
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException('Email hoặc mật khẩu không chính xác');
    }

    if (!user.isEmailVerified) {
      throw new UnauthorizedException(
        'Email chưa được xác thực. Vui lòng xác thực trước khi đăng nhập.',
      );
    }

    if (user.status === 'BLOCKED') {
      throw new UnauthorizedException('Tài khoản đã bị khóa');
    }

    // 2. Xác thực mật khẩu
    const isPasswordValid = await bcrypt.compare(
      dto.password,
      user.passwordHash,
    );
    if (!isPasswordValid) {
      throw new UnauthorizedException('Email hoặc mật khẩu không chính xác');
    }

    // 3. Tạo cặp Tokens (Access Token và Refresh Token)
    const roleNames = user.roles.map((ur) => ur.role.name);
    const tokens = await this.generateTokens(user.id, user.email, roleNames);

    // 4. Lưu Refresh Token mới vào database
    await this.saveRefreshToken(user.id, tokens.refreshToken);

    return {
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        roles: roleNames,
      },
      ...tokens,
    };
  }

  // Luồng gia hạn token và xoay vòng Refresh Token (Token Rotation) cực kỳ bảo mật
  async refreshTokens(refreshToken: string) {
    try {
      // 1. Xác thực tính hợp lệ của token
      const payload = await this.jwtService.verifyAsync<{
        sub: string;
        email: string;
        roles: string[];
      }>(refreshToken, {
        secret: this.configService.get<string>('JWT_REFRESH_SECRET'),
      });

      const tokenHash = this.hashToken(refreshToken);

      // 1b. Kiểm tra xem token này có vừa được xoay vòng gần đây không (tránh race condition khi client gọi song song)
      const cachedTokensStr = await this.redisService.get(
        `rotated-token:${tokenHash}`,
      );
      if (cachedTokensStr) {
        return JSON.parse(cachedTokensStr) as {
          accessToken: string;
          refreshToken: string;
        };
      }

      // 2. Tìm kiếm refresh token trong cơ sở dữ liệu
      const storedToken = await this.prisma.refreshToken.findUnique({
        where: { tokenHash },
        include: {
          user: {
            include: {
              roles: {
                include: {
                  role: true,
                },
              },
            },
          },
        },
      });

      // 3. Phát hiện Tấn công Phát lại (Token Reuse / Replay Attack)
      // Nếu token hợp lệ về mặt chữ ký nhưng không tồn tại trong DB, hoặc đã bị thu hồi/xoay vòng
      if (
        !storedToken ||
        storedToken.revokedAt ||
        storedToken.replacedByTokenId
      ) {
        // Thu hồi toàn bộ token hoạt động của user này để bảo vệ tài khoản khỏi kẻ tấn công
        if (payload.sub) {
          await this.prisma.refreshToken.updateMany({
            where: { userId: payload.sub },
            data: { revokedAt: new Date() },
          });
        }
        throw new ForbiddenException(
          'Phát hiện token đã được sử dụng. Vui lòng đăng nhập lại.',
        );
      }

      // Kiểm tra trạng thái hoạt động của tài khoản
      if (
        storedToken.user.status !== 'ACTIVE' ||
        storedToken.user.deletedAt !== null
      ) {
        // Thu hồi toàn bộ token của tài khoản này
        await this.prisma.refreshToken.updateMany({
          where: { userId: storedToken.userId },
          data: { revokedAt: new Date() },
        });
        throw new UnauthorizedException(
          'Tài khoản của bạn đã bị khóa hoặc không còn tồn tại trên hệ thống.',
        );
      }

      // 4. Kiểm tra hết hạn của bản ghi trong DB
      if (new Date() > storedToken.expiresAt) {
        throw new UnauthorizedException('Refresh token đã hết hạn');
      }

      // 5. Tạo cặp token mới
      const roleNames = storedToken.user.roles.map((ur) => ur.role.name);
      const tokens = await this.generateTokens(
        storedToken.userId,
        storedToken.user.email,
        roleNames,
      );

      // 6. Xoay vòng token: tạo bản ghi token mới và đánh dấu token cũ đã được thay thế
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 7); // Hết hạn sau 7 ngày

      await this.prisma.$transaction(async (tx) => {
        // Tạo token mới trước
        const newToken = await tx.refreshToken.create({
          data: {
            userId: storedToken.userId,
            tokenHash: this.hashToken(tokens.refreshToken),
            expiresAt,
          },
        });

        // Cập nhật token cũ liên kết sang token mới
        await tx.refreshToken.update({
          where: { id: storedToken.id },
          data: {
            replacedByTokenId: newToken.id,
            revokedAt: new Date(),
          },
        });
      });

      // Lưu trữ cặp token mới vào Redis với TTL 15s để xử lý các request trùng lặp song song
      await this.redisService.set(
        `rotated-token:${tokenHash}`,
        JSON.stringify(tokens),
        15,
      );

      return tokens;
    } catch (error) {
      if (
        error instanceof ForbiddenException ||
        error instanceof UnauthorizedException
      ) {
        throw error;
      }

      // Chỉ bắt các lỗi cụ thể về xác thực JWT của jsonwebtoken
      if (
        error instanceof Error &&
        (error.name === 'JsonWebTokenError' ||
          error.name === 'TokenExpiredError' ||
          error.name === 'NotBeforeError')
      ) {
        throw new UnauthorizedException(
          'Refresh token không hợp lệ hoặc đã hết hạn',
        );
      }

      // Các lỗi hệ thống hoặc cơ sở dữ liệu khác sẽ được ném ra ngoài để NestJS trả về 500
      throw error;
    }
  }

  // Thu hồi token (đăng xuất)
  async logout(refreshToken: string) {
    const tokenHash = this.hashToken(refreshToken);
    try {
      await this.prisma.refreshToken.update({
        where: { tokenHash },
        data: { revokedAt: new Date() },
      });
      return { success: true, message: 'Đăng xuất thành công' };
    } catch {
      // Bỏ qua lỗi nếu token không tồn tại
      return { success: true };
    }
  }

  // Helper sinh các JWT Tokens
  private async generateTokens(userId: string, email: string, roles: string[]) {
    const payload = { sub: userId, email, roles };

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(payload, {
        secret: this.configService.get<string>('JWT_SECRET'),
        expiresIn: this.configService.get<string>(
          'JWT_EXPIRES_IN',
        ) as unknown as number,
      }),
      this.jwtService.signAsync(payload, {
        secret: this.configService.get<string>('JWT_REFRESH_SECRET'),
        expiresIn: this.configService.get<string>(
          'JWT_REFRESH_EXPIRES_IN',
        ) as unknown as number,
      }),
    ]);

    return {
      accessToken,
      refreshToken,
    };
  }

  // Helper lưu Refresh Token vào Database
  private async saveRefreshToken(userId: string, refreshToken: string) {
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7); // Hết hạn sau 7 ngày

    await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash: this.hashToken(refreshToken),
        expiresAt,
      },
    });
  }

  async verifyEmail(dto: VerifyEmailDto) {
    await this.otpService.verifyOtp(dto.email, dto.otp, OtpType.VERIFY_EMAIL);

    await this.prisma.user.update({
      where: { email: dto.email },
      data: { isEmailVerified: true },
    });

    return {
      success: true,
      message: 'Xác thực email thành công. Bạn hiện có thể đăng nhập.',
    };
  }

  async resendVerificationEmail(email: string) {
    // 1. Kiểm tra sự tồn tại của người dùng hoạt động
    const user = await this.prisma.user.findFirst({
      where: { email, deletedAt: null },
    });

    if (!user) {
      throw new NotFoundException('Không tìm thấy tài khoản người dùng');
    }

    // 2. Kiểm tra xem tài khoản đã được xác thực chưa
    if (user.isEmailVerified) {
      throw new BadRequestException('Email đã được xác thực trước đó');
    }

    // 3. Gửi lại OTP xác thực email
    await this.otpService.sendOtp(email, OtpType.VERIFY_EMAIL);

    return {
      success: true,
      message: 'Mã OTP xác thực email đã được gửi lại thành công.',
    };
  }

  // Yêu cầu OTP khôi phục mật khẩu
  async forgotPassword(dto: ForgotPasswordDto) {
    const user = await this.prisma.user.findFirst({
      where: { email: dto.email, deletedAt: null },
    });

    // Để bảo mật (tránh dò tìm email), luôn trả về thông điệp thành công chung
    if (user) {
      await this.otpService.sendOtp(dto.email, OtpType.RESET_PASSWORD);
    }

    return {
      success: true,
      message:
        'Nếu email tồn tại trên hệ thống, mã OTP khôi phục mật khẩu đã được gửi đi.',
    };
  }

  // Khôi phục mật khẩu mới bằng OTP
  async resetPassword(dto: ResetPasswordDto) {
    if (dto.newPassword !== dto.confirmPassword) {
      throw new BadRequestException('Xác nhận mật khẩu không khớp');
    }

    // 1. Tìm người dùng
    const user = await this.prisma.user.findFirst({
      where: { email: dto.email, deletedAt: null },
    });

    if (!user) {
      throw new BadRequestException('Người dùng không tồn tại hoặc đã bị xóa');
    }

    // 2. Xác thực mã OTP
    await this.otpService.verifyOtp(dto.email, dto.otp, OtpType.RESET_PASSWORD);

    // 3. Cập nhật mật khẩu (thông qua UsersService) và thu hồi Refresh Token trong transaction
    await this.prisma.$transaction(async (tx) => {
      await this.usersService.updatePassword(user.id, dto.newPassword, tx);

      await tx.refreshToken.deleteMany({
        where: { userId: user.id },
      });
    });

    return {
      success: true,
      message: 'Khôi phục mật khẩu thành công. Vui lòng đăng nhập lại.',
    };
  }
}
