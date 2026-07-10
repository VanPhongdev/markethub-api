import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import { RedisService } from '../../redis/redis.service';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private jwtService: JwtService,
    private configService: ConfigService,
    private prisma: PrismaService,
    private redisService: RedisService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<
        Request & { user?: { sub: string; email: string; roles: string[] } }
      >();
    const token = this.extractTokenFromHeader(request);

    if (!token) {
      throw new UnauthorizedException(
        'Vui lòng đăng nhập để thực hiện hành động này',
      );
    }

    try {
      const payload = await this.jwtService.verifyAsync<{
        sub: string;
        email: string;
        roles: string[];
      }>(token, {
        secret: this.configService.get<string>('JWT_SECRET'),
      });

      // Kiểm tra trạng thái tài khoản — ưu tiên Redis cache để giảm DB query
      const cacheKey = `user-status:${payload.sub}`;
      const cachedStatus = await this.redisService.get(cacheKey);

      if (cachedStatus === null) {
        // Cache miss: query DB và cache kết quả 60 giây
        const user = await this.prisma.user.findFirst({
          where: { id: payload.sub, deletedAt: null },
          select: { status: true },
        });

        if (!user || user.status !== 'ACTIVE') {
          throw new UnauthorizedException(
            'Tài khoản đã bị khóa hoặc không còn tồn tại trên hệ thống',
          );
        }

        await this.redisService.set(cacheKey, user.status, 60);
      } else if (cachedStatus !== 'ACTIVE') {
        // Cache hit: tài khoản đang bị khóa
        throw new UnauthorizedException(
          'Tài khoản đã bị khóa hoặc không còn tồn tại trên hệ thống',
        );
      }

      // Gán payload (userId, email, roles) vào request['user'] để sử dụng ở các controller khác
      request['user'] = payload;
    } catch (e) {
      if (e instanceof UnauthorizedException) {
        throw e;
      }
      throw new UnauthorizedException(
        'Phiên đăng nhập đã hết hạn hoặc không hợp lệ',
      );
    }

    return true;
  }

  private extractTokenFromHeader(request: Request): string | undefined {
    const [type, token] = request.headers.authorization?.split(' ') ?? [];
    return type === 'Bearer' ? token : undefined;
  }
}
