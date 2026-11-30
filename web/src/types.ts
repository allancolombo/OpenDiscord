export interface User {
  id: string;
  username: string;
  displayName: string;
  avatarColor: string;
}

export interface Member extends User {
  online: boolean;
  joinedAt: number;
}

export interface ServerSummary {
  id: string;
  name: string;
  ownerId: string;
  inviteCode: string;
  createdAt: number;
}

export type ChannelType = 'text' | 'voice';

export interface Channel {
  id: string;
  serverId: string;
  name: string;
  type: ChannelType;
  position: number;
}

export interface Message {
  id: number;
  channelId: string;
  serverId: string;
  content: string;
  createdAt: number;
  editedAt: number | null;
  author: User;
}

export interface VoiceParticipant {
  socketId: string;
  userId: string;
  serverId: string;
  channelId: string;
  muted: boolean;
  deafened: boolean;
  camera: boolean;
  screen: boolean;
  userStreamId: string | null;
  screenStreamId: string | null;
  joinedAt: number;
}

export interface ServerDetails {
  server: ServerSummary;
  channels: Channel[];
  members: Member[];
  /** channelId -> participantes */
  voice: Record<string, VoiceParticipant[]>;
}
