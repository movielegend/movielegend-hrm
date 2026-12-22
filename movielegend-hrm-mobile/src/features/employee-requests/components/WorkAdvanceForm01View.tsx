import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';

const VN_DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];

function readThreeDigits(num: number, showZeroHundreds: boolean): string {
  const hundreds = Math.floor(num / 100);
  const tens = Math.floor((num % 100) / 10);
  const ones = num % 10;
  const parts: string[] = [];

  if (hundreds > 0 || showZeroHundreds) {
    parts.push(`${VN_DIGITS[hundreds]} trăm`);
    if (tens === 0 && ones > 0) parts.push('linh');
  }

  if (tens > 1) {
    parts.push(`${VN_DIGITS[tens] ?? ''} mươi`);
    if (ones === 1) parts.push('mốt');
    else if (ones === 5) parts.push('lăm');
    else if (ones > 0) parts.push(VN_DIGITS[ones] ?? '');
  } else if (tens === 1) {
    parts.push('mười');
    if (ones === 5) parts.push('lăm');
    else if (ones > 0) parts.push(VN_DIGITS[ones] ?? '');
  } else if (ones > 0) {
    parts.push(VN_DIGITS[ones] ?? '');
  }

  return parts.join(' ').trim();
}

export function numberToVietnameseWords(rawAmount: number | string | null | undefined): string {
  const n = Math.floor(Number(rawAmount || 0));
  if (!Number.isFinite(n) || n <= 0) return 'Không đồng';

  const units = ['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ', 'triệu tỷ'];
  const groups: number[] = [];
  let temp = n;
  while (temp > 0) {
    groups.push(temp % 1000);
    temp = Math.floor(temp / 1000);
  }

  const parts: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const val = groups[i] ?? 0;
    if (val === 0) continue;
    const showZeroHundreds = i < groups.length - 1;
    const text = readThreeDigits(val, showZeroHundreds);
    if (text) {
      parts.push(units[i] ? `${text} ${units[i]}` : text);
    }
  }

  const joined = `${parts.join(' ').trim()} đồng`;
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

export interface WorkAdvanceApprovalStep {
  stage?: string;
  action?: string;
  actorName?: string;
  at?: string;
  note?: string;
}

interface WorkAdvanceForm01ViewProps {
  proposerName: string;
  departmentName: string;
  purpose: string;
  amount: number;
  amountInWords?: string;
  expectedUseTime?: string;
  settlementDeadline?: string;
  bankAccount?: string;
  bankName?: string;
  createdAt?: string | Date | null;
  status?: string;
  stage?: string;
  approvalSteps?: WorkAdvanceApprovalStep[];
}

function formatVietnameseDate(dateVal?: string | Date | null): string {
  const d = dateVal ? new Date(dateVal) : new Date();
  if (isNaN(d.getTime())) return String(dateVal || '');
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `Ngày ${dd} tháng ${mm} năm ${yyyy}`;
}

function formatShortDateTime(dateVal?: string | Date | null): string {
  if (!dateVal) return '';
  const d = new Date(dateVal);
  if (isNaN(d.getTime())) return String(dateVal);
  return d.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function WorkAdvanceForm01View({
  proposerName,
  departmentName,
  purpose,
  amount,
  amountInWords,
  expectedUseTime,
  settlementDeadline,
  bankAccount,
  bankName,
  createdAt,
  status = 'PENDING',
  stage = 'PENDING_HR',
  approvalSteps = [],
}: WorkAdvanceForm01ViewProps) {
  const hrStep = approvalSteps.find(
    (s) => s.stage === 'PENDING_HR' || s.action === 'HR_APPROVED' || s.action === 'HR_VERIFIED'
  );
  const accStep = approvalSteps.find(
    (s) => s.stage === 'PENDING_ACCOUNTANT' || s.stage === 'PENDING_DISBURSEMENT' || s.action === 'DISBURSED'
  );

  const isRejected = status === 'REJECTED';
  const hrRejected = isRejected && hrStep?.action === 'REJECTED';
  const accRejected = isRejected && accStep?.action === 'REJECTED';

  const hrState: 'APPROVED' | 'REJECTED' | 'WAITING' | 'PENDING' = hrStep
    ? hrRejected
      ? 'REJECTED'
      : 'APPROVED'
    : stage === 'PENDING_HR' && status === 'PENDING'
      ? 'WAITING'
      : 'PENDING';

  const accState: 'APPROVED' | 'REJECTED' | 'WAITING' | 'PENDING' = accStep
    ? accRejected
      ? 'REJECTED'
      : 'APPROVED'
    : (stage === 'PENDING_ACCOUNTANT' || stage === 'PENDING_DISBURSEMENT') && status === 'PENDING'
      ? 'WAITING'
      : 'PENDING';

  const wordsText = amountInWords?.trim() || numberToVietnameseWords(amount);

  return (
    <View style={styles.paper}>
      {/* Company Header */}
      <Text style={styles.companyName}>CÔNG TY TNHH THƯƠNG MẠI MOVIETECH</Text>
      <Text style={styles.companyTax}>MST: 0111381671</Text>

      {/* Form Title */}
      <Text style={styles.formTitle}>MẪU 01 – GIẤY ĐỀ NGHỊ TẠM ỨNG</Text>
      <Text style={styles.formDate}>{formatVietnameseDate(createdAt)}</Text>

      {/* Form Rows */}
      <View style={styles.rowsContainer}>
        <View style={styles.fieldRow}>
          <Text style={styles.fieldLabel}>Họ và tên người đề nghị:</Text>
          <Text style={styles.fieldValue}>{proposerName || '—'}</Text>
        </View>

        <View style={styles.fieldRow}>
          <Text style={styles.fieldLabel}>Bộ phận:</Text>
          <Text style={styles.fieldValue}>{departmentName || '—'}</Text>
        </View>

        <View style={styles.fieldRow}>
          <Text style={styles.fieldLabel}>Mục đích tạm ứng:</Text>
          <Text style={styles.fieldValue}>{purpose || '—'}</Text>
        </View>

        <View style={styles.fieldRow}>
          <Text style={styles.fieldLabel}>Số tiền đề nghị tạm ứng:</Text>
          <Text style={[styles.fieldValue, styles.amountValue]}>
            {amount > 0 ? `${amount.toLocaleString('vi-VN')} VNĐ` : '—'}
          </Text>
        </View>

        <View style={styles.fieldRow}>
          <Text style={styles.fieldLabel}>Bằng chữ:</Text>
          <Text style={[styles.fieldValue, styles.italicValue]}>{wordsText}</Text>
        </View>

        <View style={styles.fieldRow}>
          <Text style={styles.fieldLabel}>Thời gian dự kiến sử dụng:</Text>
          <Text style={styles.fieldValue}>{expectedUseTime || '—'}</Text>
        </View>

        <View style={styles.fieldRow}>
          <Text style={styles.fieldLabel}>Thời hạn quyết toán:</Text>
          <Text style={styles.fieldValue}>{settlementDeadline || '—'}</Text>
        </View>

        {(bankAccount || bankName) ? (
          <View style={styles.fieldRow}>
            <Text style={styles.fieldLabel}>Tài khoản nhận tiền:</Text>
            <Text style={styles.fieldValue}>
              {[bankAccount, bankName].filter(Boolean).join(' - ')}
            </Text>
          </View>
        ) : null}
      </View>

      {/* Commitment */}
      <Text style={styles.commitment}>
        <Text style={{ fontWeight: '700' }}>Cam kết: </Text>
        Tôi cam kết sử dụng khoản tạm ứng đúng mục đích, cung cấp đầy đủ chứng từ và quyết toán đúng thời hạn.
      </Text>

      {/* 3-Column Approval Grid (Only Approve - No Signature Needed) */}
      <View style={styles.approvalTable}>
        {/* Column 1: Người đề nghị (Leader phòng ban) */}
        <View style={[styles.approvalCol, styles.approvalColBorder]}>
          <Text style={styles.colHeader}>Người đề nghị</Text>
          <Text style={styles.colSubHeader}>(Leader phòng ban)</Text>
          <View style={[styles.statusPill, { backgroundColor: '#DCFCE7' }]}>
            <MaterialCommunityIcons name="check-circle" size={12} color="#15803D" />
            <Text style={[styles.statusPillText, { color: '#15803D' }]}>Đã gửi</Text>
          </View>
          <Text style={styles.actorName} numberOfLines={2}>{proposerName || '—'}</Text>
          {createdAt ? <Text style={styles.actorTime}>{formatShortDateTime(createdAt)}</Text> : null}
        </View>

        {/* Column 2: Leader HR */}
        <View style={[styles.approvalCol, styles.approvalColBorder]}>
          <Text style={styles.colHeader}>Leader HR</Text>
          <Text style={styles.colSubHeader}>(Phê duyệt bước 1)</Text>
          <View
            style={[
              styles.statusPill,
              hrState === 'APPROVED'
                ? { backgroundColor: '#DCFCE7' }
                : hrState === 'REJECTED'
                  ? { backgroundColor: '#FEE2E2' }
                  : hrState === 'WAITING'
                    ? { backgroundColor: '#FEF3C7' }
                    : { backgroundColor: '#F1F5F9' },
            ]}
          >
            <MaterialCommunityIcons
              name={
                hrState === 'APPROVED'
                  ? 'check-circle'
                  : hrState === 'REJECTED'
                    ? 'close-circle'
                    : 'clock-outline'
              }
              size={12}
              color={
                hrState === 'APPROVED'
                  ? '#15803D'
                  : hrState === 'REJECTED'
                    ? '#DC2626'
                    : hrState === 'WAITING'
                      ? '#B45309'
                      : '#64748B'
              }
            />
            <Text
              style={[
                styles.statusPillText,
                {
                  color:
                    hrState === 'APPROVED'
                      ? '#15803D'
                      : hrState === 'REJECTED'
                        ? '#DC2626'
                        : hrState === 'WAITING'
                          ? '#B45309'
                          : '#64748B',
                },
              ]}
            >
              {hrState === 'APPROVED'
                ? 'Đã duyệt'
                : hrState === 'REJECTED'
                  ? 'Từ chối'
                  : hrState === 'WAITING'
                    ? 'Chờ duyệt'
                    : 'Chưa tới'}
            </Text>
          </View>
          <Text style={styles.actorName} numberOfLines={2}>{hrStep?.actorName || '—'}</Text>
          {hrStep?.at ? <Text style={styles.actorTime}>{formatShortDateTime(hrStep.at)}</Text> : null}
        </View>

        {/* Column 3: Leader Kế toán */}
        <View style={styles.approvalCol}>
          <Text style={styles.colHeader}>Leader Kế toán</Text>
          <Text style={styles.colSubHeader}>(Phê duyệt bước 2)</Text>
          <View
            style={[
              styles.statusPill,
              accState === 'APPROVED'
                ? { backgroundColor: '#DCFCE7' }
                : accState === 'REJECTED'
                  ? { backgroundColor: '#FEE2E2' }
                  : accState === 'WAITING'
                    ? { backgroundColor: '#FEF3C7' }
                    : { backgroundColor: '#F1F5F9' },
            ]}
          >
            <MaterialCommunityIcons
              name={
                accState === 'APPROVED'
                  ? 'check-circle'
                  : accState === 'REJECTED'
                    ? 'close-circle'
                    : 'clock-outline'
              }
              size={12}
              color={
                accState === 'APPROVED'
                  ? '#15803D'
                  : accState === 'REJECTED'
                    ? '#DC2626'
                    : accState === 'WAITING'
                      ? '#B45309'
                      : '#64748B'
              }
            />
            <Text
              style={[
                styles.statusPillText,
                {
                  color:
                    accState === 'APPROVED'
                      ? '#15803D'
                      : accState === 'REJECTED'
                        ? '#DC2626'
                        : accState === 'WAITING'
                          ? '#B45309'
                          : '#64748B',
                },
              ]}
            >
              {accState === 'APPROVED'
                ? 'Đã duyệt'
                : accState === 'REJECTED'
                  ? 'Từ chối'
                  : accState === 'WAITING'
                    ? 'Chờ duyệt'
                    : 'Chưa tới'}
            </Text>
          </View>
          <Text style={styles.actorName} numberOfLines={2}>{accStep?.actorName || '—'}</Text>
          {accStep?.at ? <Text style={styles.actorTime}>{formatShortDateTime(accStep.at)}</Text> : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  paper: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    padding: 16,
  },
  companyName: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
    letterSpacing: 0.2,
  },
  companyTax: {
    fontSize: 11.5,
    color: '#475569',
    marginTop: 2,
    marginBottom: 12,
  },
  formTitle: {
    fontSize: 15.5,
    fontWeight: '800',
    color: '#0F172A',
    textAlign: 'center',
    letterSpacing: 0.3,
  },
  formDate: {
    fontSize: 12.5,
    fontStyle: 'italic',
    color: '#475569',
    textAlign: 'center',
    marginTop: 4,
    marginBottom: 14,
  },
  rowsContainer: {
    gap: 10,
  },
  fieldRow: {
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    borderStyle: 'dashed',
    paddingBottom: 6,
  },
  fieldLabel: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#475569',
    marginBottom: 2,
  },
  fieldValue: {
    fontSize: 14,
    fontWeight: '600',
    color: '#0F172A',
    lineHeight: 20,
  },
  amountValue: {
    fontSize: 15,
    fontWeight: '800',
    color: '#0F766E',
  },
  italicValue: {
    fontStyle: 'italic',
    fontWeight: '500',
    color: '#1E293B',
  },
  commitment: {
    fontSize: 12.5,
    color: '#334155',
    lineHeight: 18,
    marginTop: 14,
    marginBottom: 14,
    backgroundColor: '#F8FAFC',
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  approvalTable: {
    flexDirection: 'row',
    borderWidth: 1,
    borderColor: '#94A3B8',
    borderRadius: 8,
    overflow: 'hidden',
  },
  approvalCol: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
  },
  approvalColBorder: {
    borderRightWidth: 1,
    borderRightColor: '#CBD5E1',
  },
  colHeader: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#0F172A',
    textAlign: 'center',
  },
  colSubHeader: {
    fontSize: 10,
    color: '#64748B',
    textAlign: 'center',
    marginBottom: 8,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 10,
    marginBottom: 6,
  },
  statusPillText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  actorName: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#1E293B',
    textAlign: 'center',
  },
  actorTime: {
    fontSize: 9.5,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 2,
  },
});
