import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsObject, IsOptional, IsString, IsUUID, ValidateIf } from 'class-validator';

export class CreateContractFieldPresetDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  companyId?: string;

  @ApiProperty()
  @IsUUID()
  contractTemplateId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((o, v) => v !== null && v !== undefined && v !== '')
  @IsUUID()
  departmentId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((o, v) => v !== null && v !== undefined && v !== '')
  @IsUUID()
  positionId?: string | null;

  @ApiProperty()
  @IsString()
  name!: string;

  @ApiProperty()
  @IsObject()
  fieldDefaults!: Record<string, any>;
}

export class UpdateContractFieldPresetDto {
  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((o, v) => v !== null && v !== undefined && v !== '')
  @IsUUID()
  contractTemplateId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((o, v) => v !== null && v !== undefined && v !== '')
  @IsUUID()
  departmentId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((o, v) => v !== null && v !== undefined && v !== '')
  @IsUUID()
  positionId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  fieldDefaults?: Record<string, any>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
