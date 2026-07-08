import { User as PrismaUser } from "@prisma/client";
import { Exclude } from "class-transformer";

export class UserEntity implements PrismaUser {
    id: string;
    email: string;
    fullName: string;
    bio: string | null;
    gender: any;
    birthday: Date | null;
    status: any;
    createdAt: Date;
    updatedAt: Date;
    deletedAt: Date | null;

    @Exclude()
    passwordHash: string;

    constructor(partial: Partial<UserEntity>) {
        Object.assign(this, partial);
    }
}
