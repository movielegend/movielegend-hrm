import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EmployeeRequestStatus, EmployeeRequestType } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDateString, IsEnum, IsNumber, IsObject, IsOptional, IsString, IsUUID, Max, Min, MinLength } from 'class-validator';

export class CreateEmployeeRequestDto {
  @ApiProperty({ enum: EmployeeRequestType })
  @IsEnum({ ...EmployeeRequestType, ACCOUNT_DELETION: 'ACCOUNT_DELETION', COMPENSATORY_WORK: 'COMPENSATORY_WORK', WORK_ADVANCE: 'WORK_ADVANCE' })
  type!: EmployeeRequestType;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  title!: string;

  @ApiProperty()
  @IsString()
  @MinLength(3)
  content!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  amount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  attachmentMetadata?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  referenceId?: string;

  @ApiPropertyOptional({ description: 'Danh sách ảnh đính kèm' })
  @IsOptional()
  @IsArray()
  images?: string[];

  @ApiPropertyOptional({ description: 'Đơn có hóa đơn VAT hay không' })
  @IsOptional()
  @IsBoolean()
  hasVat?: boolean;
}

export class EmployeeRequestQueryDto {
  @ApiPropertyOptional({ enum: EmployeeRequestType })
  @IsOptional()
  @IsEnum({ ...EmployeeRequestType, ACCOUNT_DELETION: 'ACCOUNT_DELETION', COMPENSATORY_WORK: 'COMPENSATORY_WORK', WORK_ADVANCE: 'WORK_ADVANCE' })
  type?: EmployeeRequestType;

  @ApiPropertyOptional({ enum: EmployeeRequestStatus })
  @IsOptional()
  @IsEnum(EmployeeRequestStatus)
  status?: EmployeeRequestStatus;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @IsDateString()
  fromDate?: string;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @IsOptional()
  @IsDateString()
  toDate?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  page = 1;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  limit = 20;
}

export class ApproveEmployeeRequestDto {
  @ApiPropertyOptional({ description: 'Ghi chú phê duyệt' })
  @IsOptional()
  @IsString()
  note?: string;

  @ApiPropertyOptional({ description: 'Mã giao dịch ngân hàng / Ủy nhiệm chi' })
  @IsOptional()
  @IsString()
  bankRefCode?: string;

  @ApiPropertyOptional({ description: 'Ảnh biên lai chuyển khoản / ủy nhiệm chi' })
  @IsOptional()
  @IsString()
  disbursementProofUrl?: string;

  @ApiPropertyOptional({ description: 'Duyệt chờ thanh toán và chuyển thẳng lên Ban Giám Đốc' })
  @IsOptional()
  @IsBoolean()
  forwardToAdmin?: boolean;

  @ApiPropertyOptional({ description: 'Số tài khoản ngân hàng nhận giải ngân của HR' })
  @IsOptional()
  @IsString()
  bankAccount?: string;

  @ApiPropertyOptional({ description: 'Tên ngân hàng' })
  @IsOptional()
  @IsString()
  bankName?: string;

  @ApiPropertyOptional({ description: 'Tên chủ tài khoản ngân hàng' })
  @IsOptional()
  @IsString()
  accountHolder?: string;

  @ApiPropertyOptional({ description: 'Số tiền chốt mua thực tế do HR điều chỉnh' })
  @IsOptional()
  @IsNumber()
  adjustedAmount?: number;

  @ApiPropertyOptional({ description: 'S? ti?n b�o gi�' })
  @IsOptional()
  @IsNumber()
  amount?: number;

  @ApiPropertyOptional({ description: '�on c� h�a don VAT' })
  @IsOptional()
  @IsBoolean()
  hasVat?: boolean;

  @ApiPropertyOptional({ description: 'Danh sách URL ảnh báo giá đối chứng do HR tải lên' })
  @IsOptional()
  @IsArray()
  quoteUrls?: string[];

  @ApiPropertyOptional({ description: 'Danh sách URL ảnh đính kèm do HR tải lên' })
  @IsOptional()
  @IsArray()
  images?: string[];
}

export class CreateExpenseFromPurchaseDto {
  @ApiProperty({ description: 'Số tiền thực tế đã mua sắm' })
  @IsNumber()
  amount!: number;

  @ApiPropertyOptional({ description: 'Có hóa đơn VAT không' })
  @IsOptional()
  @IsBoolean()
  hasVat?: boolean;

  @ApiPropertyOptional({ description: 'Ảnh hóa đơn / chứng từ mua hàng' })
  @IsOptional()
  @IsString()
  disbursementProofUrl?: string;

  @ApiPropertyOptional({ description: 'Danh sách ảnh hóa đơn / chứng từ mua hàng' })
  @IsOptional()
  @IsArray()
  images?: string[];

  @ApiPropertyOptional({ description: 'Ghi chú thanh toán / mua sắm của HR' })
  @IsOptional()
  @IsString()
  note?: string;

  @ApiPropertyOptional({ description: 'Số tài khoản ngân hàng nhận tiền hoàn' })
  @IsOptional()
  @IsString()
  bankAccount?: string;

  @ApiPropertyOptional({ description: 'Tên ngân hàng' })
  @IsOptional()
  @IsString()
  bankName?: string;

  @ApiPropertyOptional({ description: 'Tên chủ tài khoản ngân hàng' })
  @IsOptional()
  @IsString()
  accountHolder?: string;
}

export class RejectEmployeeRequestDto {
  @ApiProperty({ description: 'Lý do từ chối yêu cầu (bắt buộc)' })
  @IsString({ message: 'Lý do từ chối phải là chuỗi ký tự' })
  @MinLength(3, { message: 'Vui lòng nhập lý do từ chối cụ thể (tối thiểu 3 ký tự)' })
  reason!: string;

  @ApiPropertyOptional({ description: 'Từ chối vĩnh viễn (hủy đơn, không trả về HR)' })
  @IsOptional()
  @IsBoolean()
  permanentReject?: boolean;
}

export class ResubmitPurchaseByHrDto {
  @ApiPropertyOptional({ description: 'Số tiền điều chỉnh sau khi sửa' })
  @IsOptional()
  @IsNumber()
  amount?: number;

  @ApiPropertyOptional({ description: 'Số tài khoản ngân hàng' })
  @IsOptional()
  @IsString()
  bankAccount?: string;

  @ApiPropertyOptional({ description: 'Tên ngân hàng' })
  @IsOptional()
  @IsString()
  bankName?: string;

  @ApiPropertyOptional({ description: 'Tên chủ tài khoản' })
  @IsOptional()
  @IsString()
  accountHolder?: string;

  @ApiPropertyOptional({ description: 'Ghi chú giải trình lại' })
  @IsOptional()
  @IsString()
  note?: string;

  @ApiPropertyOptional({ description: 'Giải trình bổ sung của HR' })
  @IsOptional()
  @IsString()
  explanation?: string;

  @ApiPropertyOptional({ description: 'Danh sách ảnh báo giá / chứng từ đính kèm mới' })
  @IsOptional()
  @IsArray()
  images?: string[];

  @ApiPropertyOptional({ description: 'Danh sách link báo giá đính kèm mới' })
  @IsOptional()
  @IsArray()
  quoteUrls?: string[];
}

export class FulfillPurchaseByHrDto {
  @ApiPropertyOptional({ description: 'Số tiền thực tế đã mua sắm' })
  @IsOptional()
  @IsNumber()
  actualAmount?: number;

  @ApiPropertyOptional({ description: 'Ghi chú hoàn tất mua sắm và bàn giao' })
  @IsOptional()
  @IsString()
  note?: string;

  @ApiPropertyOptional({ description: 'Ảnh hàng hóa hoặc biên lai mua sắm' })
  @IsOptional()
  @IsString()
  receiptUrl?: string;

  @ApiPropertyOptional({ description: 'Danh sách ảnh sản phẩm / hóa đơn' })
  @IsOptional()
  @IsArray()
  images?: string[];

  @ApiPropertyOptional({ description: 'Danh sách URL hóa đơn, chứng từ' })
  @IsOptional()
  @IsArray()
  receiptUrls?: string[];

  @ApiPropertyOptional({ description: 'Danh sách URL ảnh nghiệm thu / bàn giao hàng hóa' })
  @IsOptional()
  @IsArray()
  deliveryProofUrls?: string[];
}

export class ExportTransactionsQueryDto {
  @ApiPropertyOptional({ description: 'Ngày cần xuất giao dịch (YYYY-MM-DD)' })
  @IsOptional()
  @IsString()
  date?: string;

  @ApiPropertyOptional({ description: 'Từ ngày (YYYY-MM-DD)' })
  @IsOptional()
  @IsString()
  fromDate?: string;

  @ApiPropertyOptional({ description: 'Đến ngày (YYYY-MM-DD)' })
  @IsOptional()
  @IsString()
  toDate?: string;

  @ApiPropertyOptional({ description: 'Trạng thái duyệt: ALL, PENDING, APPROVED, REJECTED' })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({ description: 'Loại đơn: EXPENSE, ADVANCE, ALL' })
  @IsOptional()
  @IsString()
  type?: string;

  @ApiPropertyOptional({ description: 'Phòng ban ID' })
  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @ApiPropertyOptional({ description: 'Lọc VAT: ALL, WITH_VAT, NO_VAT' })
  @IsOptional()
  @IsString()
  vatOption?: string;
}

export class ImportPaymentItemDto {
  @ApiPropertyOptional({ description: 'Mã yêu cầu (Request ID hoặc một phần mã)' })
  @IsOptional()
  @IsString()
  requestId?: string;

  @ApiPropertyOptional({ description: 'Số tiền thanh toán thực tế' })
  @IsOptional()
  @IsNumber()
  amount?: number;

  @ApiPropertyOptional({ description: 'Trạng thái chuyển khoản: SUCCESS, FAILED' })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({ description: 'Mã tham chiếu ngân hàng (FT number, Ref code)' })
  @IsOptional()
  @IsString()
  bankRefCode?: string;

  @ApiPropertyOptional({ description: 'Ghi chú giao dịch' })
  @IsOptional()
  @IsString()
  note?: string;
}

export class ImportPaymentBatchDto {
  @ApiPropertyOptional({ type: [ImportPaymentItemDto] })
  @IsOptional()
  items?: ImportPaymentItemDto[];

  @ApiPropertyOptional({ description: 'Ghi chú đợt thanh toán' })
  @IsOptional()
  @IsString()
  batchNote?: string;
}

export class RequestCancelCompensatoryDto {
  @ApiProperty({ description: 'Lý do xin hủy ca làm bù' })
  @IsString()
  @MinLength(3)
  reason!: string;
}

export class DecideCancelCompensatoryDto {
  @ApiPropertyOptional({ description: 'Ghi chú của Leader khi duyệt/từ chối hủy' })
  @IsOptional()
  @IsString()
  note?: string;
}



export class ConfirmReceiptDto {
  @ApiProperty({ description: 'Xác nhận nhận hàng (true: nhận đủ, false: từ chối nhận)' })
  @IsBoolean()
  confirmed!: boolean;

  @ApiPropertyOptional({ description: 'Ghi chú hoặc lý do nếu từ chối' })
  @IsOptional()
  @IsString()
  note?: string;
}
