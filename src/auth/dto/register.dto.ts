import {
  IsEmail,
  IsNotEmpty,
  Matches,
  IsString,
  MinLength,
  IsEnum,
  Length,
  IsDate,
} from 'class-validator';
import { Type } from 'class-transformer';

export class RegisterDto {
  @IsString()
  @IsNotEmpty({ message: 'Họ và tên không được để trống' })
  @MinLength(3, { message: 'Họ và tên ít nhất 3 ký tự' })
  @Matches(/^[A-Za-zÀ-ỹ\s]+$/, {
    message: 'Họ và tên không được chứa ký tự đặc biệt',
  })
  name: string;

  @IsEmail({}, { message: 'Email không hợp lệ' })
  @IsNotEmpty({ message: 'Email không được để trống' })
  email: string;

  @IsString()
  @IsNotEmpty({ message: 'Mật khẩu không được để trống' })
  @Length(8, 50, { message: 'Mật khẩu phải từ 8 đến 50 ký tự' })
  @Matches(
    /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&])[A-Za-z\d@$!%*?&]+$/,
    {
      message:
        'Mật khẩu chứa ít nhất một chữ hoa, một chữ thường, một số và một ký tự đặc biệt',
    },
  )
  password: string;

  @IsString()
  @IsNotEmpty({ message: 'Xác nhận mật khẩu không được để trống' })
  confirmPassword: string;

  @IsString()
  @IsEnum(['MALE', 'FEMALE', 'OTHER'], { message: 'Giới tính không hợp lệ' })
  @IsNotEmpty({ message: 'Giới tính không được để trống' })
  gender: string;

  @IsNotEmpty({ message: 'Ngày sinh không được để trống' })
  @Type(() => Date)
  @IsDate({ message: 'Ngày sinh không hợp lệ' })
  birthday: Date;
}
