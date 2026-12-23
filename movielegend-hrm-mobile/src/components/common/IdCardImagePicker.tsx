import React, { useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import ImageView from 'react-native-image-viewing';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { CustomAlert } from '../CustomAlert';
import { resolveFileUrl } from '../../utils/url';

export interface IdCardImagePickerProps {
  frontUri?: string | null;
  backUri?: string | null;
  onChangeFront: (uri: string | null) => void;
  onChangeBack: (uri: string | null) => void;
  required?: boolean;
  disabled?: boolean;
  frontError?: string;
  backError?: string;
}

export function IdCardImagePicker({
  frontUri,
  backUri,
  onChangeFront,
  onChangeBack,
  required = false,
  disabled = false,
  frontError,
  backError,
}: IdCardImagePickerProps) {
  const [zoomUri, setZoomUri] = useState<string | null>(null);
  const pickFromSource = async (
    source: 'camera' | 'library',
    onSelect: (uri: string) => void,
  ) => {
    if (disabled) return;
    try {
      if (source === 'camera') {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) {
          CustomAlert.alert(
            'Cần quyền Camera',
            'Vui lòng cấp quyền camera để chụp ảnh CCCD.',
          );
          return;
        }
        const res = await ImagePicker.launchCameraAsync({
          mediaTypes: ImagePicker.MediaTypeOptions.Images,
          quality: 0.85,
        });
        if (!res.canceled && res.assets?.[0]?.uri) {
          onSelect(res.assets[0].uri);
        }
      } else {
        const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!perm.granted) {
          CustomAlert.alert(
            'Cần quyền Thư viện ảnh',
            'Vui lòng cấp quyền truy cập thư viện ảnh để tải ảnh CCCD.',
          );
          return;
        }
        const res = await ImagePicker.launchImageLibraryAsync({
          mediaTypes: ImagePicker.MediaTypeOptions.Images,
          quality: 0.85,
        });
        if (!res.canceled && res.assets?.[0]?.uri) {
          onSelect(res.assets[0].uri);
        }
      }
    } catch {
      CustomAlert.alert('Lỗi', 'Không thể chọn hoặc chụp ảnh CCCD. Vui lòng thử lại.');
    }
  };

  const renderSlot = (
    label: string,
    uri: string | null | undefined,
    onChange: (next: string | null) => void,
    errorText?: string,
  ) => {
    const resolved = uri
      ? uri.startsWith('file://') || uri.startsWith('content://') || uri.startsWith('data:')
        ? uri
        : resolveFileUrl(uri)
      : null;

    return (
      <View style={styles.slotBlock}>
        <Text style={styles.slotLabel}>
          {label} {required ? <Text style={styles.requiredMark}>*</Text> : null}
        </Text>

        {resolved ? (
          <View style={[styles.previewCard, errorText ? styles.cardError : null]}>
            <Pressable onPress={() => setZoomUri(resolved)}>
              <Image source={{ uri: resolved }} style={styles.previewImage} resizeMode="cover" />
            </Pressable>
            <View style={styles.previewActions}>
              <Pressable
                style={styles.actionPill}
                onPress={() => void pickFromSource('camera', (next) => onChange(next))}
                disabled={disabled}
              >
                <MaterialCommunityIcons name="camera-outline" size={15} color="#102739" />
                <Text style={styles.actionPillText}>Chụp lại</Text>
              </Pressable>
              <Pressable
                style={styles.actionPill}
                onPress={() => void pickFromSource('library', (next) => onChange(next))}
                disabled={disabled}
              >
                <MaterialCommunityIcons name="image-outline" size={15} color="#102739" />
                <Text style={styles.actionPillText}>Đổi ảnh</Text>
              </Pressable>
              <Pressable
                style={[styles.actionPill, styles.removePill]}
                onPress={() => onChange(null)}
                disabled={disabled}
              >
                <MaterialCommunityIcons name="trash-can-outline" size={15} color="#DC2626" />
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={[styles.emptyCard, errorText ? styles.cardError : null]}>
            <MaterialCommunityIcons name="card-account-details-outline" size={28} color="#94A3B8" />
            <Text style={styles.emptyHint}>Chọn chụp hoặc tải ảnh rõ nét</Text>
            <View style={styles.btnRow}>
              <Pressable
                style={styles.pickBtn}
                onPress={() => void pickFromSource('camera', (next) => onChange(next))}
                disabled={disabled}
              >
                <MaterialCommunityIcons name="camera-outline" size={16} color="#102739" />
                <Text style={styles.pickBtnText}>Chụp ảnh</Text>
              </Pressable>
              <Pressable
                style={[styles.pickBtn, styles.pickBtnPrimary]}
                onPress={() => void pickFromSource('library', (next) => onChange(next))}
                disabled={disabled}
              >
                <MaterialCommunityIcons name="upload-outline" size={16} color="#FFFFFF" />
                <Text style={[styles.pickBtnText, { color: '#FFFFFF' }]}>Tải ảnh lên</Text>
              </Pressable>
            </View>
          </View>
        )}

        {errorText ? <Text style={styles.errorText}>{errorText}</Text> : null}
      </View>
    );
  };

  return (
    <View style={styles.container}>
      {renderSlot('CCCD Mặt trước', frontUri, onChangeFront, frontError)}
      {renderSlot('CCCD Mặt sau', backUri, onChangeBack, backError)}
      <ImageView
        images={zoomUri ? [{ uri: zoomUri }] : []}
        imageIndex={0}
        visible={Boolean(zoomUri)}
        onRequestClose={() => setZoomUri(null)}
        swipeToCloseEnabled
        doubleTapToZoomEnabled
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 14,
  },
  slotBlock: {
    gap: 6,
  },
  slotLabel: {
    fontSize: 13.5,
    fontWeight: '600',
    color: '#334155',
  },
  requiredMark: {
    color: '#EF4444',
  },
  emptyCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 12,
    alignItems: 'center',
    gap: 8,
  },
  cardError: {
    borderColor: '#EF4444',
  },
  emptyHint: {
    fontSize: 12.5,
    color: '#64748B',
  },
  btnRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 2,
  },
  pickBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  pickBtnPrimary: {
    backgroundColor: '#102739',
    borderColor: '#102739',
  },
  pickBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#102739',
  },
  previewCard: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    overflow: 'hidden',
    backgroundColor: '#F8FAFC',
  },
  previewImage: {
    width: '100%',
    height: 150,
    backgroundColor: '#E2E8F0',
  },
  previewActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
    padding: 8,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  actionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#F1F5F9',
  },
  removePill: {
    backgroundColor: '#FEF2F2',
  },
  actionPillText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: '#102739',
  },
  errorText: {
    color: '#EF4444',
    fontSize: 12,
    marginLeft: 2,
  },
});
