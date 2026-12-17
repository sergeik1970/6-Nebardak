import {
    ConflictException,
    Injectable,
    UnauthorizedException,
} from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { User } from "../../entities/User/user.entity";
import { QueryFailedError, Repository } from "typeorm";
import * as bcrypt from "bcryptjs";
import { RegisterDto } from "../../dto/auth/register.dto";
import { LoginDto } from "../../dto/auth/login.dto";
import { assertBcryptPasswordLength } from "../../security/bcrypt-password.policy";
import { UserRole } from "../../entities/User/user.entity";

/** bcrypt cost for every stored password; lower-cost hashes are never compared. */
export const PASSWORD_HASH_COST = 12;

export interface PublicUser {
    id: number;
    name: string;
    email: string;
    role: UserRole;
    emailVerified: boolean;
    /**
     * End of the «Своя комната» subscription (ISO), past or future; null when
     * there has never been one or payments are off.
     */
    subscriptionActiveUntil: string | null;
}

export function toPublicUser(
    user: User,
    subscriptionActiveUntil: Date | null = null,
): PublicUser {
    return {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        emailVerified: Boolean(user.emailVerifiedAt),
        subscriptionActiveUntil: subscriptionActiveUntil
            ? subscriptionActiveUntil.toISOString()
            : null,
    };
}

@Injectable()
export class AuthService {
    private readonly passwordHashCost = PASSWORD_HASH_COST;
    private readonly dummyPasswordHash =
        "$2b$12$YrfZoa2evRXChcix.a9odus2MkdPhEopc5Ycq6Q0A6G7nURa9VGde";

    constructor(
        @InjectRepository(User)
        private readonly userRepository: Repository<User>,
    ) {}

    /** Creates the account; the controller then opens its first session. */
    async register(registerDto: RegisterDto): Promise<User> {
        const { name, password } = registerDto;
        assertBcryptPasswordLength(password);
        const email = this.normalizeEmail(registerDto.email);

        const existingUser = await this.findByEmail(email);
        if (existingUser) {
            throw new ConflictException(
                "Пользователь с таким email уже существует",
            );
        }

        const hashedPassword = await bcrypt.hash(
            password,
            this.passwordHashCost,
        );

        const user = this.userRepository.create({
            name,
            email,
            password: hashedPassword,
            role: "designer",
            consentVersion: registerDto.consentVersion,
            consentAt: new Date(),
        });

        let savedUser: User;
        try {
            savedUser = await this.userRepository.save(user);
        } catch (error) {
            if (this.isUniqueViolation(error)) {
                throw new ConflictException(
                    "Пользователь с таким email уже существует",
                );
            }
            throw error;
        }

        return savedUser;
    }

    /** Verifies credentials; the controller then opens a session. */
    async login(loginDto: LoginDto): Promise<User> {
        const { password } = loginDto;
        assertBcryptPasswordLength(password);
        const email = this.normalizeEmail(loginDto.email);

        const user = await this.findByEmail(email, true);
        if (!user) {
            await this.performDummyPasswordCheck(password);
            throw this.invalidCredentials();
        }

        // Hashes below the current cost are intentionally never compared with
        // the supplied password. Those accounts require a forced password
        // reset; dummy cost-12 work keeps the response non-enumerable.
        if (!this.hasAcceptedPasswordCost(user.password)) {
            await this.performDummyPasswordCheck(password);
            throw this.invalidCredentials();
        }

        const isPasswordValid = await bcrypt.compare(password, user.password);
        if (!isPasswordValid) {
            throw this.invalidCredentials();
        }

        return user;
    }

    async getUserById(id: number): Promise<User | null> {
        return this.userRepository.findOne({ where: { id } });
    }

    findUserByEmail(email: string): Promise<User | null> {
        return this.findByEmail(this.normalizeEmail(email));
    }

    async setPassword(userId: number, password: string): Promise<void> {
        assertBcryptPasswordLength(password);
        await this.userRepository.update(
            { id: userId },
            { password: await bcrypt.hash(password, this.passwordHashCost) },
        );
    }

    /**
     * Re-authentication for sensitive account actions. Same cost-12 work
     * whether or not the hash is usable, like login.
     */
    async verifyPassword(userId: number, password: string): Promise<boolean> {
        assertBcryptPasswordLength(password);
        const user = await this.userRepository
            .createQueryBuilder("user")
            .addSelect("user.password")
            .where("user.id = :userId", { userId })
            .getOne();

        if (!user || !this.hasAcceptedPasswordCost(user.password)) {
            await this.performDummyPasswordCheck(password);
            return false;
        }
        return bcrypt.compare(password, user.password);
    }

    async updateName(userId: number, name: string): Promise<User | null> {
        await this.userRepository.update({ id: userId }, { name });
        return this.getUserById(userId);
    }

    /** Sessions, links, observations and projects cascade in the database. */
    async deleteUser(userId: number): Promise<void> {
        await this.userRepository.delete({ id: userId });
    }

    /** Idempotent: the first confirmation time is kept. */
    async markEmailVerified(userId: number, now = new Date()): Promise<void> {
        await this.userRepository
            .createQueryBuilder()
            .update(User)
            .set({ emailVerifiedAt: now })
            .where("id = :userId", { userId })
            .andWhere('"emailVerifiedAt" IS NULL')
            .execute();
    }

    private normalizeEmail(email: string): string {
        return email.trim().toLowerCase();
    }

    private hasAcceptedPasswordCost(hash: string): boolean {
        try {
            return bcrypt.getRounds(hash) >= this.passwordHashCost;
        } catch {
            return false;
        }
    }

    private performDummyPasswordCheck(password: string): Promise<boolean> {
        return bcrypt.compare(password, this.dummyPasswordHash);
    }

    private invalidCredentials(): UnauthorizedException {
        return new UnauthorizedException("Неверный email или пароль");
    }

    private findByEmail(
        email: string,
        includePassword = false,
    ): Promise<User | null> {
        const query = this.userRepository
            .createQueryBuilder("user")
            .where("LOWER(user.email) = :email", { email });

        if (includePassword) {
            query.addSelect("user.password");
        }

        return query.getOne();
    }

    private isUniqueViolation(error: unknown): boolean {
        if (!(error instanceof QueryFailedError)) return false;
        const driverError = error.driverError as { code?: string };
        return driverError.code === "23505";
    }
}
