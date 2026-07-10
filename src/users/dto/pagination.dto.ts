import { IsOptional, IsInt, Min, Max } from 'class-validator';
import { Type } from 'class-transformer';

export class PaginationDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Trang phải là số nguyên' })
  @Min(1, { message: 'Trang tối thiểu là 1' })
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Số lượng bản ghi mỗi trang phải là số nguyên' })
  @Min(1, { message: 'Số lượng bản ghi mỗi trang tối thiểu là 1' })
  @Max(100, { message: 'Số lượng bản ghi mỗi trang tối đa là 100' })
  limit?: number = 20;
}
