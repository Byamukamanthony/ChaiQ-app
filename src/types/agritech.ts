export type UserRole = 'farmer' | 'field_officer' | 'org_admin' | 'super_admin';
export type SupportedLanguage = 'English' | 'Luganda' | 'Runyankore' | 'Swahili';
export type SeverityLevel = 'Low' | 'Medium' | 'High';
export type ObservationStatus = 'Open' | 'In Treatment' | 'Follow-up Due' | 'Resolved' | 'Escalated';
export type CaseStatus = 'Open' | 'Assigned' | 'Monitoring' | 'Resolved' | 'Escalated';
export type FollowUpOutcome = 'Pending' | 'Improving' | 'Resolved' | 'Worsened' | 'Escalated';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
  phone?: string;
  role: UserRole;
  organisationId?: string;
  organisationName?: string;
  district?: string;
  subCounty?: string;
  location?: string;
  preferredLanguage?: SupportedLanguage;
  subscription: 'Free' | 'Premium';
  farmHealth: number;
  credits: number;
  status?: 'active' | 'suspended';
  createdAt: any;
  updatedAt?: any;
}

export interface Organisation {
  id: string;
  name: string;
  type: 'Cooperative' | 'Tea Estate' | 'Extension NGO' | 'Processor';
  district: string;
  region?: string;
  contactEmail?: string;
  contactPhone?: string;
  status: 'active' | 'suspended';
  createdBy?: string;
  createdAt: any;
}

export interface Farm {
  id: string;
  farmerId: string;
  farmerName?: string;
  organisationId?: string;
  name: string;
  district: string;
  subCounty?: string;
  parish?: string;
  acreage: number;
  elevationMeters?: number;
  soilMoisture?: number;
  soilPh?: number;
  airTempC?: number;
  soilTempC?: number;
  humidityPct?: number;
  rainfallMm?: number;
  nitrogenLevel?: 'Low' | 'Good' | 'Optimal';
  healthScore?: number;
  createdAt: any;
  updatedAt?: any;
}

export interface FarmPlot {
  id: string;
  farmId: string;
  farmerId: string;
  organisationId?: string;
  name: string;
  teaVariety: string;
  areaAcres: number;
  growthStage?: string;
  healthScore?: number;
  createdAt: any;
}

export interface CropObservation {
  id: string;
  farmerId: string;
  farmerName?: string;
  farmId?: string;
  farmName?: string;
  plotId?: string;
  plotName?: string;
  organisationId?: string;
  district?: string;
  clientOfflineId?: string;
  diseaseName: string;
  isHealthy?: boolean;
  affectedArea?: string;
  cause?: string;
  confidence: number;
  severity: SeverityLevel;
  recommendedAction?: string;
  treatmentSteps: string[];
  notes?: string;
  imageDataUrl?: string;
  imageUrl?: string;
  storagePath?: string;
  status: ObservationStatus;
  followUpDate?: string;
  createdAt: any;
}

export interface CropCase {
  id: string;
  observationId?: string;
  organisationId: string;
  farmerId: string;
  farmerName?: string;
  farmId?: string;
  farmName?: string;
  district?: string;
  diseaseName: string;
  severity: SeverityLevel;
  assignedOfficerId?: string;
  assignedOfficerName?: string;
  status: CaseStatus;
  agronomicNotes?: string;
  notionPageId?: string;
  notionPageUrl?: string;
  notionPageLastEditedAt?: string;
  notionSyncStatus?: 'pending' | 'synced' | 'failed';
  notionSyncError?: string;
  notionSyncedAt?: any;
  notionPulledAt?: any;
  lastNotionReviewedAt?: string;
  createdAt: any;
  updatedAt?: any;
}

export interface FieldVisit {
  id: string;
  organisationId: string;
  officerId: string;
  officerName?: string;
  farmerId: string;
  farmerName?: string;
  farmId: string;
  farmName?: string;
  caseId?: string;
  visitDate: string;
  findings: string;
  recommendations: string;
  followUpRequired?: boolean;
  createdAt: any;
}

export interface FollowUpRecord {
  id: string;
  observationId: string;
  farmerId: string;
  farmerName?: string;
  organisationId?: string;
  diseaseName?: string;
  dueDate: string;
  outcome: FollowUpOutcome;
  notes?: string;
  updatedBy?: string;
  createdAt: any;
  updatedAt?: any;
}

export interface AlertItem {
  id: string;
  type: 'warning' | 'info' | 'danger';
  category?: 'Pest' | 'Disease' | 'Weather' | 'Advisory';
  title: string;
  message: string;
  region?: string;
  organisationId?: string;
  createdAt: any;
}

export interface WeatherData {
  tempC: number;
  humidity: number;
  windKph: number;
  condition: string;
  location: string;
  advice: string;
  updatedAt: string;
  soilMoisturePct?: number;
  soilTempC?: number;
  soilPh?: number;
  nitrogenLevel?: 'Low' | 'Good' | 'Optimal';
  soilNitrogenGkg?: number;
  elevationM?: number;
  precipitationMm?: number;
  locationSource?: 'gps' | 'district';
  resolvedDistrict?: string;
}

export interface AuditLogEntry {
  id: string;
  actorId: string;
  actorEmail?: string;
  actorRole?: string;
  organisationId?: string;
  action: string;
  entityType: string;
  entityId?: string;
  details?: string;
  createdAt: any;
}
