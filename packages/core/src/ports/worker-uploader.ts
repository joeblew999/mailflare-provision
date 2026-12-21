export interface WorkerUploadSpec {
  accountId: string;
  workerName: string;
  mailflareRepo: string;
  mailflareRef: string;
  d1DatabaseId: string;
  d1DatabaseName: string;
  r2BucketName: string;
  queues: {
    inbound: string;
    inboundDlq: string;
    outbound: string;
    agent: string;
  };
  vars: Record<string, string>;
  secrets: Record<string, string>;
  placement?: string;
}

export interface WorkerUploadResult {
  workerName: string;
  versionId?: string;
  url: string;
}

export interface WorkerUploader {
  upload(spec: WorkerUploadSpec): Promise<WorkerUploadResult>;
}
