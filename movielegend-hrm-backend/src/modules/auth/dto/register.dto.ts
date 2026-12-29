import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FacePoseType, Gender } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  ArrayMaxSize,
  IsDateString,
  IsArray,
  IsEmail,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class FaceImageDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  fileId?: string;

  @ApiProperty({ enum: FacePoseType })
  @IsEnum(FacePoseType)
  pose!: FacePoseType;

  @ApiProperty()
  @IsString()
  imageUrl!: string;
}

export class RegisterDto {
  @ApiProperty()
  @IsString()
  fullName!: string;

  @ApiProperty()
  @IsString()
  phone!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiProperty()
  @IsString()
  @MinLength(8)
  password!: string;

  @ApiProperty()
  @IsString()
  idCardNumber!: string;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @IsDateString()
  dateOfBirth?: string;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @IsDateString()
  joinDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((o) => Boolean(o.idCardFrontFileId))
  @IsUUID()
  idCardFrontFileId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((o) => Boolean(o.idCardBackFileId))
  @IsUUID()
  idCardBackFileId?: string;

  @ApiPropertyOptional({ enum: Gender })
  @IsOptional()
  @IsEnum(Gender)
  gender?: Gender;

  @ApiProperty()
  @IsUUID()
  requestedDepartmentId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  avatarUrl?: string;

  @ApiPropertyOptional({ type: [FaceImageDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FaceImageDto)
  faceImages?: FaceImageDto[];
}
