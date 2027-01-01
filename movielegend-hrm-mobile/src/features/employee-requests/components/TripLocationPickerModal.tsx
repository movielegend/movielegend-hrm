import React, { useState, useEffect } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Location from 'expo-location';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import MapView, { Marker, Region } from '../../../lib/Maps';

export interface TripCoordinates {
  latitude: number;
  longitude: number;
  address?: string;
}

interface TripLocationPickerModalProps {
  visible: boolean;
  initialCoords?: TripCoordinates | null;
  initialAddress?: string;
  onClose: () => void;
  onConfirm: (coords: TripCoordinates) => void;
}

const DEFAULT_REGION: Region = {
  latitude: 21.0285,
  longitude: 105.8542,
  latitudeDelta: 0.02,
  longitudeDelta: 0.02,
};

function formatGeoAddress(place: Location.LocationGeocodedAddress): string {
  const parts = [
    place.streetNumber && place.street
      ? `${place.streetNumber} ${place.street}`
      : place.street || place.name,
    place.subregion || place.district,
    place.city || place.region,
  ]
    .map((p) => (p || '').trim())
    .filter(Boolean);
  return Array.from(new Set(parts)).join(', ');
}

export function TripLocationPickerModal({
  visible,
  initialCoords,
  initialAddress,
  onClose,
  onConfirm,
}: TripLocationPickerModalProps) {
  const [region, setRegion] = useState<Region>(DEFAULT_REGION);
  const [pin, setPin] = useState<{ latitude: number; longitude: number } | null>(null);
  const [resolvedAddress, setResolvedAddress] = useState<string>('');
  const [searchText, setSearchText] = useState<string>('');
  const [isSearching, setIsSearching] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const reverseGeocode = async (latitude: number, longitude: number) => {
    try {
      const results = await Location.reverseGeocodeAsync({ latitude, longitude });
      const firstPlace = results?.[0];
      if (firstPlace) {
        const formatted = formatGeoAddress(firstPlace);
        if (formatted) {
          setResolvedAddress(formatted);
          return;
        }
      }
    } catch {
      // Fallback to coordinates if reverse geocoding fails
    }
    setResolvedAddress(`${latitude.toFixed(5)}, ${longitude.toFixed(5)}`);
  };

  useEffect(() => {
    if (!visible) return;
    setErrorMsg(null);
    setSearchText(initialAddress || '');

    if (initialCoords?.latitude && initialCoords?.longitude) {
      const nextRegion: Region = {
        latitude: initialCoords.latitude,
        longitude: initialCoords.longitude,
        latitudeDelta: 0.012,
        longitudeDelta: 0.012,
      };
      setRegion(nextRegion);
      setPin({ latitude: initialCoords.latitude, longitude: initialCoords.longitude });
      setResolvedAddress(initialCoords.address || initialAddress || '');
      if (!initialCoords.address) {
        void reverseGeocode(initialCoords.latitude, initialCoords.longitude);
      }
    } else {
      setRegion(DEFAULT_REGION);
      setPin(null);
      setResolvedAddress(initialAddress || '');
    }
  }, [visible, initialCoords, initialAddress]);

  const handleLocateMe = async () => {
    setErrorMsg(null);
    setIsLocating(true);
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setErrorMsg('Chưa được cấp quyền vị trí. Vui lòng chạm trực tiếp lên bản đồ để ghim.');
        return;
      }
      const pos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const { latitude, longitude } = pos.coords;
      setPin({ latitude, longitude });
      setRegion({
        latitude,
        longitude,
        latitudeDelta: 0.01,
        longitudeDelta: 0.01,
      });
      await reverseGeocode(latitude, longitude);
    } catch {
      setErrorMsg('Không lấy được vị trí hiện tại. Bạn có thể chạm lên bản đồ để chọn.');
    } finally {
      setIsLocating(false);
    }
  };

  const handleSearchAddress = async () => {
    const q = searchText.trim();
    if (!q) return;
    setErrorMsg(null);
    setIsSearching(true);
    try {
      const results = await Location.geocodeAsync(q);
      const firstCoord = results?.[0];
      if (firstCoord) {
        const { latitude, longitude } = firstCoord;
        setPin({ latitude, longitude });
        setRegion({
          latitude,
          longitude,
          latitudeDelta: 0.012,
          longitudeDelta: 0.012,
        });
        await reverseGeocode(latitude, longitude);
      } else {
        setErrorMsg('Không tìm thấy địa điểm này. Thử nhập rõ tên đường/quận/thành phố hơn.');
      }
    } catch {
      setErrorMsg('Không thể tìm kiếm địa điểm lúc này.');
    } finally {
      setIsSearching(false);
    }
  };

  const handleMapPress = (e: any) => {
    const coord = e?.nativeEvent?.coordinate;
    if (!coord?.latitude || !coord?.longitude) return;
    setErrorMsg(null);
    setPin({ latitude: coord.latitude, longitude: coord.longitude });
    void reverseGeocode(coord.latitude, coord.longitude);
  };

  const handleConfirm = () => {
    const target = pin || { latitude: region.latitude, longitude: region.longitude };
    onConfirm({
      latitude: target.latitude,
      longitude: target.longitude,
      address: resolvedAddress || `${target.latitude.toFixed(5)}, ${target.longitude.toFixed(5)}`,
    });
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={styles.container}>
        <SafeAreaView edges={['top']} style={styles.headerSafe}>
          <View style={styles.header}>
            <Pressable onPress={onClose} style={styles.headerBtn} hitSlop={8}>
              <Text style={styles.cancelText}>Hủy</Text>
            </Pressable>
            <Text style={styles.headerTitle}>Chọn vị trí công tác</Text>
            <Pressable onPress={handleConfirm} style={styles.headerBtn} hitSlop={8}>
              <Text style={styles.confirmHeaderText}>Xong</Text>
            </Pressable>
          </View>

          <View style={styles.searchBarRow}>
            <View style={styles.searchInputWrap}>
              <Ionicons name="search-outline" size={18} color="#64748B" />
              <TextInput
                style={styles.searchInput}
                value={searchText}
                onChangeText={setSearchText}
                placeholder="Tìm địa chỉ, tòa nhà, tỉnh thành..."
                placeholderTextColor="#94A3B8"
                returnKeyType="search"
                onSubmitEditing={() => void handleSearchAddress()}
              />
              {searchText.length > 0 && (
                <Pressable onPress={() => setSearchText('')} hitSlop={8}>
                  <Ionicons name="close-circle" size={18} color="#94A3B8" />
                </Pressable>
              )}
            </View>
            <Pressable
              style={styles.searchBtn}
              onPress={() => void handleSearchAddress()}
              disabled={isSearching}
            >
              {isSearching ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.searchBtnText}>Tìm</Text>
              )}
            </Pressable>
          </View>

          {errorMsg ? (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          ) : null}
        </SafeAreaView>

        <View style={styles.mapWrap}>
          <MapView
            style={StyleSheet.absoluteFill}
            region={region}
            onRegionChangeComplete={setRegion}
            onPress={handleMapPress}
            showsUserLocation
          >
            {pin ? <Marker coordinate={pin} /> : null}
          </MapView>

          <Pressable
            style={styles.locateFab}
            onPress={() => void handleLocateMe()}
            disabled={isLocating}
          >
            {isLocating ? (
              <ActivityIndicator size="small" color="#0284C7" />
            ) : (
              <MaterialCommunityIcons name="crosshairs-gps" size={18} color="#0284C7" />
            )}
            <Text style={styles.locateFabText}>
              {isLocating ? 'Đang định vị...' : 'Vị trí của tôi'}
            </Text>
          </Pressable>
        </View>

        <SafeAreaView edges={['bottom']} style={styles.footerSafe}>
          <View style={styles.footerCard}>
            <View style={styles.addressRow}>
              <MaterialCommunityIcons name="map-marker" size={20} color="#0284C7" />
              <View style={{ flex: 1 }}>
                <Text style={styles.addressLabel}>
                  {pin ? 'Vị trí đã ghim' : 'Chạm lên bản đồ hoặc tìm địa chỉ để ghim'}
                </Text>
                <Text style={styles.addressValue} numberOfLines={2}>
                  {resolvedAddress || 'Chưa có tọa độ cụ thể'}
                </Text>
              </View>
            </View>

            <Pressable style={styles.confirmBtn} onPress={handleConfirm}>
              <Ionicons name="checkmark-circle-outline" size={18} color="#FFFFFF" />
              <Text style={styles.confirmBtnText}>Xác nhận vị trí này</Text>
            </Pressable>
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  headerSafe: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  headerBtn: {
    minWidth: 54,
  },
  cancelText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#64748B',
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  confirmHeaderText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0284C7',
    textAlign: 'right',
  },
  searchBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  searchInputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    paddingHorizontal: 12,
    height: 40,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: '#0F172A',
    paddingVertical: 0,
  },
  searchBtn: {
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: '#102739',
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  errorBanner: {
    marginHorizontal: 16,
    marginBottom: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: '#FEF2F2',
  },
  errorText: {
    fontSize: 12.5,
    color: '#DC2626',
    fontWeight: '500',
  },
  mapWrap: {
    flex: 1,
    position: 'relative',
  },
  locateFab: {
    position: 'absolute',
    right: 16,
    bottom: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#FFFFFF',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  locateFabText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0284C7',
  },
  footerSafe: {
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  footerCard: {
    padding: 16,
    gap: 12,
  },
  addressRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  addressLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
  },
  addressValue: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
    marginTop: 2,
  },
  confirmBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#102739',
    height: 46,
    borderRadius: 12,
  },
  confirmBtnText: {
    fontSize: 14.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
