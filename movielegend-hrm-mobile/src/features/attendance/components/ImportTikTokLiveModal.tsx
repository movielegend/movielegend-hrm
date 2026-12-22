import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';

import { useImportTikTokLiveSessions } from '../../../hooks/useAttendance';
import type { ImportTikTokLiveResponse } from '../../../types/attendance.types';
import { CustomAlert } from '../../../components/CustomAlert';
import { normalizeApiError } from '../../../utils/api-error';

interface SelectedTikTokFile {
  uri: string;
  name: string;
  size?: number | null;
  mimeType?: string;
}

interface Props {
  visible: boolean;
  onClose: () => void;
  month?: number;
  year?: number;
  departmentId?: string;
  departmentName?: string;
  onSuccess?: () => void;
}

function formatFileSize(bytes?: number | null): string {
  if (typeof bytes !== 'number' || bytes <= 0) return 'Không rõ dung lượng';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function ImportTikTokLiveModal({
  visible,
  onClose,
  month: initialMonth,
  year: initialYear,
  departmentId,
  departmentName,
  onSuccess,
}: Props) {
  const now = new Date();
  const [month, setMonth] = useState(initialMonth ?? now.getMonth() + 1);
  const [year, setYear] = useState(initialYear ?? now.getFullYear());
  const [files, setFiles] = useState<SelectedTikTokFile[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<ImportTikTokLiveResponse | null>(null);

  const importMutation = useImportTikTokLiveSessions();

  useEffect(() => {
    if (visible) {
      if (initialMonth) setMonth(initialMonth);
      if (initialYear) setYear(initialYear);
      setErrorMsg(null);
      setImportResult(null);
    }
  }, [visible, initialMonth, initialYear]);

  const changeMonth = (delta: number) => {
    let nextMonth = month + delta;
    let nextYear = year;
    if (nextMonth > 12) {
      nextMonth = 1;
      nextYear += 1;
    } else if (nextMonth < 1) {
      nextMonth = 12;
      nextYear -= 1;
    }
    setMonth(nextMonth);
    setYear(nextYear);
  };

  const handlePickFiles = async () => {
    try {
      setErrorMsg(null);
      setImportResult(null);

      const res = await DocumentPicker.getDocumentAsync({
        type: [
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/vnd.ms-excel',
          'text/csv',
          'text/comma-separated-values',
          'application/csv',
        ],
        multiple: true,
        copyToCacheDirectory: true,
      });

      if (res.canceled || !res.assets || res.assets.length === 0) return;

      setFiles((prev) => {
        const next = [...prev];
        for (const asset of res.assets) {
          const exists = next.some((f) => f.name === asset.name && f.size === asset.size);
          if (!exists) {
            next.push({
              uri: asset.uri,
              name: asset.name,
              size: asset.size,
              mimeType: asset.mimeType,
            });
          }
        }
        return next;
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể chọn file TikTok');
    }
  };

  const handleRemoveFile = (index: number) => {
    setFiles((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleClose = () => {
    if (importMutation.isPending) return;
    setFiles([]);
    setErrorMsg(null);
    setImportResult(null);
    onClose();
  };

  const handleSubmit = async () => {
    if (files.length === 0) {
      CustomAlert.alert('Chưa chọn file', 'Vui lòng chọn ít nhất 1 file Excel (.xlsx) hoặc CSV xuất từ TikTok.');
      return;
    }

    try {
      setErrorMsg(null);
      const res = await importMutation.mutateAsync({
        month,
        year,
        departmentId,
        files: files.map((f) => ({
          uri: f.uri,
          name: f.name,
          mimeType: f.mimeType,
        })),
      });

      setImportResult(res);

      const readCount = res.totalSessionsParsed ?? res.totalRowsRead ?? 0;
      const matchedCount = res.matchedCount ?? 0;
      const unmatchedCount = (res.unmatchedCount ?? 0) + (res.skippedCount ?? 0);

      CustomAlert.alert(
        'Import dữ liệu TikTok thành công',
        res.message ||
          `Tháng ${month}/${year}:\n• Đã đọc: ${readCount} phiên Live\n• Khớp nhân sự: ${matchedCount} phiên\n• Chưa khớp / bỏ qua: ${unmatchedCount} phiên`,
        [
          {
            text: 'Hoàn tất',
            onPress: () => {
              onSuccess?.();
              handleClose();
            },
          },
        ]
      );
    } catch (err: any) {
      const normalized = normalizeApiError(err);
      setErrorMsg(normalized.message || 'Lỗi khi import dữ liệu TikTok');
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={handleClose}>
      <View style={styles.overlay}>
        <View style={styles.sheet}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              <View style={styles.headerIconBox}>
                <Ionicons name="logo-tiktok" size={18} color="#FFFFFF" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.title}>Import dữ liệu TikTok Live</Text>
                <Text style={styles.subtitle} numberOfLines={1}>
                  {departmentName ? `Phòng ban: ${departmentName}` : 'Đối chiếu phiên Live theo ca & kênh'}
                </Text>
              </View>
            </View>
            <Pressable onPress={handleClose} hitSlop={8} style={styles.closeBtn}>
              <Ionicons name="close" size={20} color="#64748B" />
            </Pressable>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.body}>
            {/* Month/Year Selector */}
            <Text style={styles.sectionLabel}>Kỳ đối chiếu</Text>
            <View style={styles.monthStepper}>
              <Pressable onPress={() => changeMonth(-1)} style={styles.monthStepBtn} hitSlop={8}>
                <Ionicons name="chevron-back" size={18} color="#102739" />
              </Pressable>
              <View style={styles.monthCenter}>
                <Ionicons name="calendar-outline" size={16} color="#0F766E" />
                <Text style={styles.monthText}>
                  Tháng {String(month).padStart(2, '0')} / {year}
                </Text>
              </View>
              <Pressable onPress={() => changeMonth(1)} style={styles.monthStepBtn} hitSlop={8}>
                <Ionicons name="chevron-forward" size={18} color="#102739" />
              </Pressable>
            </View>

            {/* File Picker Zone */}
            <View style={styles.sectionHeaderRow}>
              <Text style={styles.sectionLabel}>File xuất từ TikTok (.xlsx, .csv)</Text>
              {files.length > 0 && (
                <Text style={styles.fileCountText}>{files.length} file đã chọn</Text>
              )}
            </View>

            <Pressable
              style={({ pressed }) => [styles.uploadBox, pressed && styles.uploadBoxPressed]}
              onPress={handlePickFiles}
              disabled={importMutation.isPending}
            >
              <View style={styles.uploadIconCircle}>
                <MaterialCommunityIcons name="file-upload-outline" size={24} color="#0F766E" />
              </View>
              <Text style={styles.uploadTitle}>Chọn 1 hoặc nhiều file TikTok</Text>
              <Text style={styles.uploadHint}>
                Có thể chọn đồng thời file của nhiều kênh (VD: Máy Chiếu + SayHi)
              </Text>
            </Pressable>

            {/* Selected Files List */}
            {files.length > 0 && (
              <View style={styles.fileList}>
                {files.map((file, idx) => {
                  const isCsv = file.name.toLowerCase().endsWith('.csv');
                  return (
                    <View key={`${file.name}-${idx}`} style={styles.fileRow}>
                      <View style={[styles.fileTypeIcon, isCsv ? styles.fileIconCsv : styles.fileIconXlsx]}>
                        <MaterialCommunityIcons
                          name={isCsv ? 'file-delimited-outline' : 'file-excel-outline'}
                          size={18}
                          color={isCsv ? '#0284C7' : '#059669'}
                        />
                      </View>
                      <View style={styles.fileMeta}>
                        <Text style={styles.fileName} numberOfLines={1}>
                          {file.name}
                        </Text>
                        <Text style={styles.fileSize}>{formatFileSize(file.size)}</Text>
                      </View>
                      <Pressable
                        onPress={() => handleRemoveFile(idx)}
                        style={styles.removeFileBtn}
                        hitSlop={8}
                        disabled={importMutation.isPending}
                      >
                        <Ionicons name="trash-outline" size={17} color="#EF4444" />
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            )}

            {/* Error Box */}
            {errorMsg && (
              <View style={styles.errorBox}>
                <Ionicons name="alert-circle-outline" size={18} color="#DC2626" />
                <Text style={styles.errorText}>{errorMsg}</Text>
              </View>
            )}

            {/* Result Summary */}
            {importResult && (
              <View style={styles.resultBox}>
                <Text style={styles.resultTitle}>Kết quả đối chiếu</Text>
                <View style={styles.resultGrid}>
                  <View style={styles.resultStat}>
                    <Text style={styles.resultNum}>
                      {importResult.totalSessionsParsed ?? importResult.totalRowsRead ?? 0}
                    </Text>
                    <Text style={styles.resultLabel}>Đã đọc</Text>
                  </View>
                  <View style={styles.resultStat}>
                    <Text style={[styles.resultNum, { color: '#15803D' }]}>
                      {importResult.matchedCount ?? 0}
                    </Text>
                    <Text style={styles.resultLabel}>Khớp thành công</Text>
                  </View>
                  <View style={styles.resultStat}>
                    <Text style={[styles.resultNum, { color: '#B45309' }]}>
                      {(importResult.unmatchedCount ?? 0) + (importResult.skippedCount ?? 0)}
                    </Text>
                    <Text style={styles.resultLabel}>Chưa khớp</Text>
                  </View>
                </View>
              </View>
            )}
          </ScrollView>

          {/* Footer */}
          <View style={styles.footer}>
            <Pressable style={styles.cancelBtn} onPress={handleClose} disabled={importMutation.isPending}>
              <Text style={styles.cancelBtnText}>Đóng</Text>
            </Pressable>
            <Pressable
              style={[
                styles.submitBtn,
                (files.length === 0 || importMutation.isPending) && styles.submitBtnDisabled,
              ]}
              onPress={() => void handleSubmit()}
              disabled={files.length === 0 || importMutation.isPending}
            >
              {importMutation.isPending ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <>
                  <Ionicons name="cloud-upload-outline" size={18} color="#FFFFFF" />
                  <Text style={styles.submitBtnText}>
                    Import {files.length > 0 ? `(${files.length})` : ''}
                  </Text>
                </>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '88%',
    paddingBottom: Platform.OS === 'ios' ? 28 : 16,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
    marginRight: 8,
  },
  headerIconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#102739',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  subtitle: {
    fontSize: 12,
    fontWeight: '500',
    color: '#64748B',
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 12,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 16,
    marginBottom: 8,
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#334155',
    marginBottom: 8,
  },
  fileCountText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F766E',
    marginBottom: 8,
  },
  monthStepper: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 10,
  },
  monthStepBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  monthCenter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  monthText: {
    fontSize: 15,
    fontWeight: '800',
    color: '#102739',
  },
  uploadBox: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#0F766E',
    backgroundColor: '#F0FDFA',
    borderRadius: 16,
    paddingVertical: 20,
    paddingHorizontal: 16,
    alignItems: 'center',
  },
  uploadBoxPressed: {
    opacity: 0.85,
  },
  uploadIconCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#CCFBF1',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  uploadTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  uploadHint: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    marginTop: 4,
  },
  fileList: {
    marginTop: 12,
    gap: 8,
  },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
  },
  fileTypeIcon: {
    width: 34,
    height: 34,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fileIconXlsx: {
    backgroundColor: '#DCFCE7',
  },
  fileIconCsv: {
    backgroundColor: '#E0F2FE',
  },
  fileMeta: {
    flex: 1,
  },
  fileName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  fileSize: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  removeFileBtn: {
    padding: 6,
  },
  errorBox: {
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    padding: 12,
  },
  errorText: {
    flex: 1,
    fontSize: 12,
    color: '#B91C1C',
    fontWeight: '500',
  },
  resultBox: {
    marginTop: 12,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 12,
  },
  resultTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
    marginBottom: 8,
  },
  resultGrid: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  resultStat: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    paddingVertical: 8,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  resultNum: {
    fontSize: 16,
    fontWeight: '800',
    color: '#102739',
  },
  resultLabel: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
  },
  footer: {
    flexDirection: 'row',
    gap: 10,
    paddingHorizontal: 20,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  cancelBtn: {
    flex: 1,
    height: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#475569',
  },
  submitBtn: {
    flex: 2,
    height: 46,
    borderRadius: 12,
    backgroundColor: '#102739',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  submitBtnDisabled: {
    opacity: 0.5,
  },
  submitBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
