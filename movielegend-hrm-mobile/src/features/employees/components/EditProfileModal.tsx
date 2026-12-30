import React, { useState, useEffect } from 'react';
import {
  StyleSheet,
  Text,
  View,
  Pressable,
  Modal,
  TextInput,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
} from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../api/client';
import { uploadFile } from '../../../api/uploads.api';
import { useAuth } from '../../../providers/AuthProvider';
import { CustomAlert } from '../../../components/CustomAlert';
import { IdCardImagePicker } from '../../../components/common/IdCardImagePicker';
import { newsfeedKeys } from '../../../constants/queryKeys';
import { resolveFileUrl } from '../../../utils/url';

export interface EditProfileModalProps {
  visible: boolean;
  onClose: () => void;
  initialFullName?: string;
  initialName?: string;
  initialPhone?: string;
  initialEmail?: string;
  initialIdCardFrontUrl?: string;
  initialIdCardBackUrl?: string;
}

export function EditProfileModal({
  visible,
  onClose,
  initialFullName = '',
  initialName = '',
  initialPhone = '',
  initialEmail = '',
  initialIdCardFrontUrl = '',
  initialIdCardBackUrl = '',
}: EditProfileModalProps) {
  const [editForm, setEditForm] = useState({
    fullName: '',
    phone: '',
    email: '',
  });
  const [idCardFrontUri, setIdCardFrontUri] = useState<string | null>(null);
  const [idCardBackUri, setIdCardBackUri] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const { reloadProfile } = useAuth();
  const queryClient = useQueryClient();

  const resolvedInitialFront = initialIdCardFrontUrl
    ? resolveFileUrl(initialIdCardFrontUrl) || initialIdCardFrontUrl
    : null;
  const resolvedInitialBack = initialIdCardBackUrl
    ? resolveFileUrl(initialIdCardBackUrl) || initialIdCardBackUrl
    : null;

  useEffect(() => {
    if (visible) {
      setErrorMsg(null);
      setEditForm({
        fullName: initialFullName || initialName || '',
        phone: initialPhone || '',
        email: initialEmail || '',
      });
      setIdCardFrontUri(resolvedInitialFront);
      setIdCardBackUri(resolvedInitialBack);
    }
  }, [
    visible,
    initialFullName,
    initialName,
    initialPhone,
    initialEmail,
    resolvedInitialFront,
    resolvedInitialBack,
  ]);

  const handleSave = async () => {
    const trimmedFullName = editForm.fullName.trim();
    const trimmedPhone = editForm.phone.trim();
    const trimmedEmail = editForm.email.trim();
    setErrorMsg(null);

    if (!trimmedFullName) {
      setErrorMsg('Vui lòng nhập họ và tên.');
      return;
    }

    if (!trimmedPhone) {
      setErrorMsg('Vui lòng nhập số điện thoại.');
      return;
    }

    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setErrorMsg('Địa chỉ email không đúng định dạng.');
      return;
    }

    try {
      setIsSaving(true);

      const isLocalUri = (uri: string | null) =>
        Boolean(uri && (uri.startsWith('file://') || uri.startsWith('content://') || uri.startsWith('data:')));

      let nextFrontUrl: string | null | undefined = undefined;
      if (isLocalUri(idCardFrontUri) && idCardFrontUri) {
        const uploaded = await uploadFile({
          uri: idCardFrontUri,
          name: `cccd-front-${Date.now()}.jpg`,
          mimeType: 'image/jpeg',
          purpose: 'EMPLOYEE_DOCUMENT',
        });
        nextFrontUrl = uploaded.fileUrl;
      } else if (idCardFrontUri !== resolvedInitialFront) {
        nextFrontUrl = idCardFrontUri;
      }

      let nextBackUrl: string | null | undefined = undefined;
      if (isLocalUri(idCardBackUri) && idCardBackUri) {
        const uploaded = await uploadFile({
          uri: idCardBackUri,
          name: `cccd-back-${Date.now()}.jpg`,
          mimeType: 'image/jpeg',
          purpose: 'EMPLOYEE_DOCUMENT',
        });
        nextBackUrl = uploaded.fileUrl;
      } else if (idCardBackUri !== resolvedInitialBack) {
        nextBackUrl = idCardBackUri;
      }

      await apiClient.patch('/users/me', {
        fullName: trimmedFullName,
        name: trimmedFullName,
        phone: trimmedPhone,
        email: trimmedEmail,
        ...(nextFrontUrl !== undefined ? { idCardFrontUrl: nextFrontUrl ?? '' } : {}),
        ...(nextBackUrl !== undefined ? { idCardBackUrl: nextBackUrl ?? '' } : {}),
      });
      await reloadProfile();
      void queryClient.invalidateQueries({ queryKey: newsfeedKeys.all });
      onClose();
      setTimeout(() => {
        CustomAlert.alert('Thành công', 'Cập nhật thông tin thành công.');
      }, 320);
    } catch (error: any) {
      setErrorMsg(error?.response?.data?.message || 'Không thể cập nhật thông tin');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.modalOverlay}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.modalContent}>
          <View style={styles.dragHandle} />
          <Text style={styles.modalTitle}>Chỉnh sửa thông tin</Text>
          <Text style={styles.modalSubtitle}>
            Cập nhật họ tên, liên hệ và ảnh CCCD 2 mặt của bạn.
          </Text>

          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.scrollContent}
          >
            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>
                Họ và tên <Text style={styles.required}>*</Text>
              </Text>
              <TextInput
                style={styles.input}
                value={editForm.fullName}
                onChangeText={(t) => setEditForm((prev) => ({ ...prev, fullName: t }))}
                placeholder="Nhập họ và tên"
                placeholderTextColor="#94A3B8"
                autoCapitalize="words"
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>
                Số điện thoại <Text style={styles.required}>*</Text>
              </Text>
              <TextInput
                style={styles.input}
                value={editForm.phone}
                onChangeText={(t) => setEditForm((prev) => ({ ...prev, phone: t }))}
                keyboardType="phone-pad"
                placeholder="Nhập số điện thoại"
                placeholderTextColor="#94A3B8"
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Email</Text>
              <TextInput
                style={styles.input}
                value={editForm.email}
                onChangeText={(t) => setEditForm((prev) => ({ ...prev, email: t }))}
                keyboardType="email-address"
                autoCapitalize="none"
                placeholder="Nhập địa chỉ email"
                placeholderTextColor="#94A3B8"
              />
            </View>

            <View style={styles.inputGroup}>
              <IdCardImagePicker
                frontUri={idCardFrontUri}
                backUri={idCardBackUri}
                onChangeFront={setIdCardFrontUri}
                onChangeBack={setIdCardBackUri}
                disabled={isSaving}
              />
            </View>

            {errorMsg ? (
              <View style={styles.errorBanner}>
                <Text style={styles.errorBannerText}>{errorMsg}</Text>
              </View>
            ) : null}

            <View style={styles.modalActions}>
              <Pressable style={styles.btnCancel} onPress={onClose} disabled={isSaving}>
                <Text style={styles.btnCancelText}>Hủy</Text>
              </Pressable>
              <Pressable style={styles.btnSave} onPress={handleSave} disabled={isSaving}>
                {isSaving ? (
                  <ActivityIndicator color="#fff" size="small" />
                ) : (
                  <Text style={styles.btnSaveText}>Lưu thay đổi</Text>
                )}
              </Pressable>
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: '#fff',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingTop: 12,
    paddingHorizontal: 24,
    paddingBottom: Platform.OS === 'ios' ? 36 : 24,
    maxHeight: '85%',
  },
  dragHandle: {
    width: 40,
    height: 4,
    backgroundColor: '#E2E8F0',
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 16,
  },
  modalTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#102739',
    marginBottom: 6,
  },
  modalSubtitle: {
    fontSize: 13,
    color: '#64748B',
    lineHeight: 18,
    marginBottom: 20,
  },
  scrollContent: {
    paddingBottom: 8,
  },
  inputGroup: {
    marginBottom: 16,
  },
  inputLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#334155',
    marginBottom: 8,
  },
  required: {
    color: '#EF4444',
  },
  input: {
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    color: '#0F172A',
  },
  modalActions: {
    flexDirection: 'row',
    marginTop: 12,
    gap: 12,
  },
  btnCancel: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnCancelText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#475569',
  },
  btnSave: {
    flex: 1,
    backgroundColor: '#102739',
    paddingVertical: 14,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnSaveText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#fff',
  },
  errorBanner: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  errorBannerText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#DC2626',
  },
});
