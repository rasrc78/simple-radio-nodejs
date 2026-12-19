export interface MusicData {
    id: number;
    path: string;
    like: number;
    dislike: number;
}

export type StreamCallback = (error?: Error | null) => void;
