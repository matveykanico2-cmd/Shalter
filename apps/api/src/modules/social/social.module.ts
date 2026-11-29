import { Module } from "@nestjs/common";
import { UsersModule } from "../users/users.module.js";
import { SocialController } from "./social.controller.js";
import { SocialRepository } from "./social.repository.js";
import { SocialService } from "./social.service.js";

@Module({ imports: [UsersModule], controllers: [SocialController], providers: [SocialRepository, SocialService], exports: [SocialRepository] })
export class SocialModule {}
