import React from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import MapView, { Marker } from '../../../lib/Maps';

interface TripLocationPreviewCardProps {
  latitude: number;
  longitude: number;
  locationLabel?: string;
}

export function TripLocationPreviewCard({
  latitude,
  longitude,
  locationLabel,
}: TripLocationPreviewCardProps) {
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const handleOpenMaps = () => {
    const encodedLabel = encodeURIComponent(locationLabel || 'Vị trí công tác');
    const url = Platform.select({
      ios: `https://maps.apple.com/?ll=${lat},${lng}&q=${encodedLabel}`,
      android: `geo:${lat},${lng}?q=${lat},${lng}(${encodedLabel})`,
      default: `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`,
    });
    if (url) {
      Linking.openURL(url).catch(() => {
        void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`);
      });
    }
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.mapContainer} pointerEvents="none">
        <MapView
          style={StyleSheet.absoluteFill}
          initialRegion={{
            latitude: lat,
            longitude: lng,
            latitudeDelta: 0.008,
            longitudeDelta: 0.008,
          }}
        >
          <Marker coordinate={{ latitude: lat, longitude: lng }} />
        </MapView>
      </View>
      <Pressable style={styles.openMapsBtn} onPress={handleOpenMaps}>
        <MaterialCommunityIcons name="directions" size={16} color="#0284C7" />
        <Text style={styles.openMapsText}>Mở chỉ đường trên Maps</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginTop: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    overflow: 'hidden',
    backgroundColor: '#F8FAFC',
  },
  mapContainer: {
    height: 150,
    width: '100%',
  },
  openMapsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    backgroundColor: '#F0F9FF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  openMapsText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0284C7',
  },
});
