import { apiClient, unwrapData } from './client';
import type { ApiResponse } from '../types/api.types';
import { normalizePagination, type PaginatedResult } from '../types/pagination.types';
import type {
  AttendanceAdjustment,
  AttendanceAdjustmentPayload,
  AttendanceHistoryFilters,
  AttendanceLocation,
  AttendanceLocationPayload,
  AttendanceRecord,
  CurrentAttendanceResponse,
  AttendanceDetail,
  CheckInPayload,
  CheckOutPayload,
  Coordinates,
  ImportTikTokLiveResponse,
  LiveReconciliationFields,
  ReassignTikTokSessionPayload,
} from '../types/attendance.types';

export async function pingAttendanceServer(): Promise<{ pingMs: number; success: boolean }> {
  const start = Date.now();
  try {
    await apiClient.get('/attendance/ping', { timeout: 8_000 });
    const pingMs = Math.max(1, Date.now() - start);
    return { pingMs, success: true };
  } catch (error) {
    const pingMs = Date.now() - start;
    return { pingMs, success: false };
  }
}

export async function checkIn(payload: CheckInPayload): Promise<AttendanceRecord> {
  const response = await apiClient.post<ApiResponse<AttendanceRecord>>('/attendance/check-in', payload, {
    timeout: 45_000,
  });
  return unwrapData(response);
}

export async function checkOut(payload: CheckOutPayload): Promise<AttendanceRecord> {
  const response = await apiClient.post<ApiResponse<AttendanceRecord>>('/attendance/check-out', payload, {
    timeout: 45_000,
  });
  return unwrapData(response);
}

export async function getAttendanceHistory(filters: AttendanceHistoryFilters = {}): Promise<PaginatedResult<AttendanceRecord>> {
  const response = await apiClient.get<ApiResponse<PaginatedResult<AttendanceRecord>>>('/attendance/my', {
    params: cleanOwnAttendanceParams(filters),
  });
  return unwrapData(response);
}

export async function getAttendanceReport(filters: AttendanceHistoryFilters = {}): Promise<PaginatedResult<AttendanceRecord>> {
  const response = await apiClient.get<ApiResponse<PaginatedResult<AttendanceRecord>>>('/attendance', {
    params: cleanReportAttendanceParams(filters),
  });
  return unwrapData(response);
}

export async function getAttendanceDashboardStats(filters: AttendanceHistoryFilters = {}): Promise<{ totalUsers: number; present: number; onTime: number; late: number; absent: number }> {
  const response = await apiClient.get<ApiResponse<{ totalUsers: number; present: number; onTime: number; late: number; absent: number }>>('/attendance/dashboard', {
    params: cleanReportAttendanceParams(filters),
  });
  return unwrapData(response);
}

export async function getCurrentAttendance(): Promise<CurrentAttendanceResponse> {
  const response = await apiClient.get<ApiResponse<CurrentAttendanceResponse>>('/attendance/current');
  return unwrapData(response);
}

export async function getAttendanceDetail(id: string): Promise<AttendanceDetail> {
  const response = await apiClient.get<ApiResponse<AttendanceDetail>>(`/attendance/${id}`);
  return unwrapData(response);
}

export async function getActiveAttendanceLocations(): Promise<AttendanceLocation[]> {
  const response = await apiClient.get<ApiResponse<AttendanceLocation[]>>('/attendance/locations/active');
  return unwrapData(response);
}

export async function createAttendanceAdjustment(payload: AttendanceAdjustmentPayload): Promise<AttendanceAdjustment> {
  const response = await apiClient.post<ApiResponse<AttendanceAdjustment>>('/attendance/adjustments', payload);
  return unwrapData(response);
}

export async function approveAttendanceAdjustment(id: string): Promise<AttendanceAdjustment> {
  const response = await apiClient.post<ApiResponse<AttendanceAdjustment>>(`/attendance/adjustments/${id}/approve`);
  return unwrapData(response);
}

export async function createAttendanceLocation(payload: AttendanceLocationPayload): Promise<AttendanceLocation> {
  const response = await apiClient.post<ApiResponse<AttendanceLocation>>('/attendance/locations', payload);
  return unwrapData(response);
}

export async function updateAttendanceLocation(id: string, payload: Partial<AttendanceLocationPayload> & { isActive?: boolean }): Promise<AttendanceLocation> {
  const response = await apiClient.patch<ApiResponse<AttendanceLocation>>(`/attendance/locations/${id}`, payload);
  return unwrapData(response);
}

export async function deleteAttendanceLocation(id: string): Promise<AttendanceLocation> {
  const response = await apiClient.delete<ApiResponse<AttendanceLocation>>(`/attendance/locations/${id}`);
  return unwrapData(response);
}

export async function trackLocation(payload: Coordinates): Promise<unknown> {
  const response = await apiClient.post<ApiResponse<unknown>>('/attendance/location-tracking', {
    latitude: payload.latitude,
    longitude: payload.longitude,
    ...(typeof payload.accuracy === 'number' ? { accuracyMeters: Math.round(payload.accuracy) } : {}),
  });
  return unwrapData(response);
}

function cleanReportAttendanceParams(filters: AttendanceHistoryFilters): Partial<AttendanceHistoryFilters> {
  return {
    ...(filters.departmentId ? { departmentId: filters.departmentId } : {}),
    ...(filters.fromDate ? { fromDate: filters.fromDate } : {}),
    ...(filters.toDate ? { toDate: filters.toDate } : {}),
    ...(filters.page ? { page: filters.page } : {}),
    ...(filters.limit ? { limit: filters.limit } : {}),
    ...(filters.status ? { status: filters.status } : {}),
  };
}

function cleanOwnAttendanceParams(filters: AttendanceHistoryFilters): Omit<AttendanceHistoryFilters, 'departmentId'> {
  return {
    ...(filters.status ? { status: filters.status } : {}),
    ...(typeof filters.page === 'number' ? { page: filters.page } : {}),
    ...(typeof filters.limit === 'number' ? { limit: filters.limit } : {}),
    ...(filters.fromDate ? { fromDate: filters.fromDate } : {}),
    ...(filters.toDate ? { toDate: filters.toDate } : {}),
  };
}

function cleanPaginationFallback(filters: AttendanceHistoryFilters): { page?: number; limit?: number } {
  return {
    ...(typeof filters.page === 'number' ? { page: filters.page } : {}),
    ...(typeof filters.limit === 'number' ? { limit: filters.limit } : {}),
  };
}

export interface MonthlyTimesheetDailyRecord extends LiveReconciliationFields {
  date: string;
  dayOfWeek: string;
  isSunday: boolean;
  checkInAt: string | null;
  checkOutAt: string | null;
  status: string;
  shiftName: string;
  lateMinutes: number;
  otHours: number;
  workedHours: number;
  surplusMinutes?: number | null;
  leaveTitle?: string | null;
  notes?: string | null;
}

export interface MonthlyTimesheetData {
  month: number;
  year: number;
  standardWorkingDays: number;
  actualWorkingDays: number;
  officialWorkingDays?: number;
  finalOfficialImageUrl?: string | null;
  paidLeaveDays: number;
  unpaidLeaveDays: number;
  totalWorkedHours: number;
  totalLateMinutes: number;
  totalEarlyMinutes: number;
  otHours: number;
  departmentOtMultiplier: number;
  dailyRecords: MonthlyTimesheetDailyRecord[];
}

export interface CompanyTimesheetEmployee extends MonthlyTimesheetData {
  userId: string;
  userCode: string;
  fullName: string;
  departmentName: string;
  positionName: string;
}

export interface CompanyTimesheetResponse {
  month: number;
  year: number;
  totalEmployees: number;
  items: CompanyTimesheetEmployee[];
}

export interface ImportTimesheetItem {
  userCode: string;
  fullName?: string;
  standardWorkingDays?: number;
  actualWorkingDays?: number;
  paidLeaveDays?: number;
  unpaidLeaveDays?: number;
  otHours?: number;
  lateMinutes?: number;
  earlyMinutes?: number;
  note?: string;
}

export interface ImportTimesheetPayload {
  month: number;
  year: number;
  items: ImportTimesheetItem[];
}

export async function getMyMonthlyTimesheet(params?: { month?: number; year?: number }): Promise<MonthlyTimesheetData> {
  const response = await apiClient.get<ApiResponse<MonthlyTimesheetData>>('/attendance/timesheet/my', {
    params,
  });
  return unwrapData(response);
}

export async function getCompanyMonthlyTimesheet(params?: {
  month?: number;
  year?: number;
  departmentId?: string;
  search?: string;
}): Promise<CompanyTimesheetResponse> {
  const response = await apiClient.get<ApiResponse<CompanyTimesheetResponse>>('/attendance/timesheet/company', {
    params,
  });
  return unwrapData(response);
}

export async function importMonthlyTimesheet(payload: ImportTimesheetPayload): Promise<{ success: boolean; message: string; importedCount: number }> {
  const response = await apiClient.post<ApiResponse<{ success: boolean; message: string; importedCount: number }>>('/attendance/timesheet/import', payload);
  return unwrapData(response);
}

export interface UploadTimesheetImagePayload {
  userId?: string;
  month: number;
  year: number;
  imageUrl: string;
  officialWorkingDays?: number;
  note?: string;
}

export async function uploadTimesheetOfficialImage(payload: UploadTimesheetImagePayload): Promise<{ success: boolean; message: string; imageUrl: string }> {
  const response = await apiClient.post<ApiResponse<{ success: boolean; message: string; imageUrl: string }>>('/attendance/timesheet/upload-image', payload);
  return unwrapData(response);
}

export interface TikTokUploadFile {
  uri: string;
  name: string;
  mimeType?: string;
}

export interface ImportTikTokLivePayload {
  month: number;
  year: number;
  departmentId?: string;
  files: TikTokUploadFile[];
}

export async function importTikTokLiveSessions(
  payload: ImportTikTokLivePayload
): Promise<ImportTikTokLiveResponse> {
  const formData = new FormData();
  formData.append('month', String(payload.month));
  formData.append('year', String(payload.year));
  if (payload.departmentId) {
    formData.append('departmentId', payload.departmentId);
  }

  payload.files.forEach((file) => {
    formData.append('files', {
      uri: file.uri,
      name: file.name,
      type:
        file.mimeType ||
        (file.name.toLowerCase().endsWith('.csv')
          ? 'text/csv'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
    } as unknown as Blob);
  });

  const response = await apiClient.post<ApiResponse<ImportTikTokLiveResponse>>(
    '/attendance/tiktok-live/import',
    formData,
    {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 60_000,
    }
  );
  return unwrapData(response);
}

export async function reassignTikTokLiveSession(
  payload: ReassignTikTokSessionPayload
): Promise<AttendanceRecord> {
  const response = await apiClient.patch<ApiResponse<AttendanceRecord>>(
    '/attendance/tiktok-live/reassign',
    payload
  );
  return unwrapData(response);
}
