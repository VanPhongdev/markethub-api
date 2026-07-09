import { Injectable, BadRequestException } from '@nestjs/common';
import { RedisService } from '../redis/redis.service';
import { MailService } from '../mail/mail.service';
import { OtpType } from './enums/otp-type.enum';
import * as crypto from 'crypto';

@Injectable()
export class OtpService {
  constructor(
    private readonly redisService: RedisService,
    private readonly mailService: MailService,
  ) { }

  // Helper sinh mã OTP ngẫu nhiên 6 chữ số
  private generateOtp(): string {
    return crypto.randomInt(100000, 1000000).toString();
  }

  // Mã hóa một chuỗi sử dụng SHA-256
  private hashOtp(otp: string): string {
    return crypto.createHash('sha256').update(otp).digest('hex');
  }

  // Gửi mã OTP và lưu vào Redis (gồm chống spam cooldown và init attempt limit)
  async sendOtp(email: string, type: OtpType): Promise<void> {
    const cooldownKey = `otp-cooldown:${email}:${type}`;
    const otpKey = `otp:${email}:${type}`;
    const attemptsKey = `otp-attempts:${email}:${type}`;

    // 1. Kiểm tra chống spam (cooldown 60s)
    const cooldownExists = await this.redisService.get(cooldownKey);
    if (cooldownExists) {
      const remainingTime = await this.redisService.ttl(cooldownKey);
      throw new BadRequestException(
        `Vui lòng đợi thêm ${remainingTime > 0 ? remainingTime : 60} giây trước khi yêu cầu mã OTP mới.`,
      );
    }

    // 2. Sinh mã OTP mới
    const otp = this.generateOtp();
    const otpHash = this.hashOtp(otp);

    // 3. Lưu vào Redis
    await this.redisService.set(otpKey, otpHash, 300); // Hết hạn sau 5 phút
    await this.redisService.set(attemptsKey, '0', 300); // Giới hạn lần thử cùng thời gian hết hạn OTP
    await this.redisService.set(cooldownKey, '1', 60); // Cooldown yêu cầu lại sau 60 giây

    // 4. Gửi email chứa OTP
    await this.mailService.sendOtp(email, otp, type);
  }

  // Xác thực mã OTP (giới hạn 5 lần thử sai, tự động xóa key khi thành công hoặc bị khóa)
  async verifyOtp(
    email: string,
    code: string,
    type: OtpType,
  ): Promise<boolean> {
    const otpKey = `otp:${email}:${type}`;
    const attemptsKey = `otp-attempts:${email}:${type}`;

    // 1. Kiểm tra số lần nhập sai trước
    const attemptsStr = await this.redisService.get(attemptsKey);
    const attempts = attemptsStr ? parseInt(attemptsStr, 10) : 0;
    if (attempts >= 5) {
      await this.redisService.del(otpKey);
      await this.redisService.del(attemptsKey);
      throw new BadRequestException(
        'Mã OTP đã bị khóa do nhập sai quá nhiều lần. Vui lòng yêu cầu mã mới.',
      );
    }

    // 2. Lấy OTP hash từ Redis
    const storedOtpHash = await this.redisService.get(otpKey);
    if (!storedOtpHash) {
      throw new BadRequestException('Mã OTP không đúng hoặc đã hết hạn');
    }

    const inputOtpHash = this.hashOtp(code);

    // 3. So khớp OTP
    if (storedOtpHash !== inputOtpHash) {
      const newAttempts = await this.redisService.incr(attemptsKey);
      if (newAttempts === 1) {
        await this.redisService.expire(attemptsKey, 300); // Đặt hạn 5 phút cho lần nhập sai đầu tiên
      }
      if (newAttempts >= 5) {
        await this.redisService.del(otpKey);
        await this.redisService.del(attemptsKey);
        throw new BadRequestException(
          'Mã OTP đã bị khóa do nhập sai quá nhiều lần. Vui lòng yêu cầu mã mới.',
        );
      }
      throw new BadRequestException(
        `Mã OTP không chính xác. Bạn còn lại ${5 - newAttempts} lần thử.`,
      );
    }

    // 4. Nếu đúng: Xóa OTP và key đếm lần thử để tránh replay attack
    await this.redisService.del(otpKey);
    await this.redisService.del(attemptsKey);

    return true;
  }
}
