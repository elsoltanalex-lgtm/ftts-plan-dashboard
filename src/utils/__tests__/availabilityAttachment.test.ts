import { describe, it, expect } from 'vitest';
import {
  AVAILABILITY_FILE_ACCEPT,
  MAX_AVAILABILITY_FILE_BYTES,
  getSiteProofDocument,
  validateAvailabilityAttachmentFile,
} from '../proofDocument';
import { mapEtahaRecordToSiteRecord } from '../../hooks/useEtahaAPI';

describe('Availability (الإتاحة) PDF & Image Attachment Support', () => {
  it('exposes the exact accept filter for PDF and all image MIME types', () => {
    expect(AVAILABILITY_FILE_ACCEPT).toBe('.pdf,application/pdf,image/*');
  });

  it('allows application/pdf (.pdf) and image/* types (jpeg, png, webp, etc.) while rejecting unsupported formats and >15MB files', () => {
    expect(
      validateAvailabilityAttachmentFile({
        name: 'handover-cert.pdf',
        type: 'application/pdf',
        size: 1024 * 500,
      })
    ).toEqual({ valid: true, kind: 'pdf' });

    expect(
      validateAvailabilityAttachmentFile({
        name: 'HANDOVER.PDF',
        type: '',
        size: 2048,
      })
    ).toEqual({ valid: true, kind: 'pdf' });

    for (const [name, type] of [
      ['photo.jpg', 'image/jpeg'],
      ['scan.png', 'image/png'],
      ['modern.webp', 'image/webp'],
      ['snapshot.heic', 'image/heic'],
    ]) {
      expect(validateAvailabilityAttachmentFile({ name, type, size: 100_000 })).toEqual({
        valid: true,
        kind: 'image',
      });
    }

    const badType = validateAvailabilityAttachmentFile({
      name: 'script.exe',
      type: 'application/x-msdownload',
      size: 1024,
    });
    expect(badType.valid).toBe(false);
    expect(badType.error).toBeTruthy();

    const tooLarge = validateAvailabilityAttachmentFile({
      name: 'huge.pdf',
      type: 'application/pdf',
      size: MAX_AVAILABILITY_FILE_BYTES + 1,
    });
    expect(tooLarge.valid).toBe(false);
    expect(tooLarge.error).toContain('15 MB');
  });

  it('resolves PDF (Google Drive & inline Data URL) and image previews seamlessly on mapped Availability sites', () => {
    const drivePdfSite = mapEtahaRecordToSiteRecord({
      Code: 'ET-101',
      'اسم العميل': 'بنك مصر',
      المستند: 'approval.pdf (420 KB)',
      documentUrl: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing',
    } as any);

    const driveProof = getSiteProofDocument(drivePdfSite);
    expect(driveProof).not.toBeNull();
    expect(driveProof?.isPdf).toBe(true);
    expect(driveProof?.isGoogleDrive).toBe(true);
    expect(driveProof?.previewUrl).toBe('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/preview');
    expect(driveProof?.downloadUrl).toBe('https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMnOp');

    const dataPdfSite = mapEtahaRecordToSiteRecord({
      Code: 'ET-102',
      'اسم العميل': 'مستشفى السلام',
      المستند: 'delivery.pdf',
      documentUrl: 'data:application/pdf;base64,JVBERi0xLjQK',
    } as any);

    const dataPdfProof = getSiteProofDocument(dataPdfSite);
    expect(dataPdfProof?.isPdf).toBe(true);
    expect(dataPdfProof?.isDataUrl).toBe(true);
    expect(dataPdfProof?.mimeType).toBe('application/pdf');

    const webpImageSite = mapEtahaRecordToSiteRecord({
      Code: 'ET-103',
      'اسم العميل': 'مدرسة النور',
      المستند: 'site-photo.webp',
      documentUrl: 'https://srqkxzgaijcagseesvej.supabase.co/storage/v1/object/public/site-attachments/site-photo.webp',
    } as any);

    const imageProof = getSiteProofDocument(webpImageSite);
    expect(imageProof?.isImage).toBe(true);
    expect(imageProof?.isPdf).toBe(false);
    expect(imageProof?.mimeType).toBe('image/webp');
  });
});
