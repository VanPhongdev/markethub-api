import { Injectable, Logger } from '@nestjs/common';
import { OtpType } from '../otp/enums/otp-type.enum';

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  sendOtp(email: string, otp: string, type: OtpType): Promise<void> {
    const subject =
      type === OtpType.VERIFY_EMAIL
        ? 'MarketHub - Xác thực tài khoản của bạn'
        : 'MarketHub - Khôi phục mật khẩu của bạn';

    const title =
      type === OtpType.VERIFY_EMAIL
        ? 'XÁC THỰC EMAIL ĐĂNG KÝ'
        : 'KHÔI PHỤC MẬT KHẨU';

    const message =
      type === OtpType.VERIFY_EMAIL
        ? 'Chào mừng bạn đến với MarketHub! Vui lòng nhập mã OTP sau để xác thực email của bạn.'
        : 'Bạn vừa gửi yêu cầu khôi phục mật khẩu. Vui lòng nhập mã OTP sau để đặt lại mật khẩu mới.';

    // In ra console log để phục vụ debug trong môi trường local
    this.logger.log(`
========================================================================
GỬI EMAIL ĐẾN: ${email}
TIÊU ĐỀ: ${subject}
LOẠI OTP: ${type}
------------------------------------------------------------------------
${title}

${message}
Mã OTP của bạn là: [ ${otp} ] (Có hiệu lực trong vòng 5 phút)

// TODO: Sau này khi deploy thật, hãy thay thế logic này bằng các thư viện gửi mail chuyên nghiệp
// như nodemailer kết hợp với các dịch vụ SMTP (Gmail, SendGrid, Amazon SES) hoặc Resend.
========================================================================
    `);
    return Promise.resolve();
  }
}
