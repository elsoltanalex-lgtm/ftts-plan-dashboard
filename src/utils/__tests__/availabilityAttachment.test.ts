import { describe, it, expect } from 'vitest';
import {
  AVAILABILITY_FILE_ACCEPT,
  MAX_AVAILABILITY_FILE_BYTES,
  getSiteProofDocument,
  getSiteDocumentMetadataOnly,
  extractGoogleDriveFileId,
  validateAvailabilityAttachmentFile,
} from '../proofDocument';
import { mapEtahaRecordToSiteRecord } from '../../hooks/useEtahaAPI';
import { mapOrangeRecordToSiteRecord } from '../../hooks/useOrangeAPI';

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

  it('resolves Orange attachments from driveFileId, webViewLink, uc?id links, and distinguishes missing-URL metadata', () => {
    // 1. Orange site with driveFileId only (documentUrl empty) -> reconstructs viewable Google Drive URLs
    const driveIdOnlyOrange = mapOrangeRecordToSiteRecord({
      'Site code': '0111DE',
      المستند: '111DE 114DE استلام المنطقة.pdf (830.6 KB)',
      driveFileId: '1WB6Pms2_p2d29NwIDes8xMX5qSze3TBt',
    } as any);
    const idDoc = getSiteProofDocument(driveIdOnlyOrange);
    expect(idDoc).not.toBeNull();
    expect(idDoc?.isGoogleDrive).toBe(true);
    expect(idDoc?.fileId).toBe('1WB6Pms2_p2d29NwIDes8xMX5qSze3TBt');
    expect(idDoc?.url).toBe('https://drive.google.com/file/d/1WB6Pms2_p2d29NwIDes8xMX5qSze3TBt/view?usp=drivesdk');
    expect(idDoc?.previewUrl).toBe('https://drive.google.com/file/d/1WB6Pms2_p2d29NwIDes8xMX5qSze3TBt/preview');
    expect(getSiteDocumentMetadataOnly(driveIdOnlyOrange)).toBeNull();

    // 2. Orange site with uc?export=download or open?id Google Drive URL or webViewLink -> normalizes for direct view
    expect(extractGoogleDriveFileId('https://drive.google.com/open?id=1Y-vbR94tFBlz2cU8ET8MUA9RYGK0YUlu')).toBe(
      '1Y-vbR94tFBlz2cU8ET8MUA9RYGK0YUlu'
    );
    const webViewOrange = mapOrangeRecordToSiteRecord({
      'Site code': '0589DE',
      webViewLink: 'https://drive.google.com/uc?id=1Y-vbR94tFBlz2cU8ET8MUA9RYGK0YUlu&export=download',
      المستند: 'handover.pdf',
    } as any);
    const webViewDoc = getSiteProofDocument(webViewOrange);
    expect(webViewDoc?.url).toBe('https://drive.google.com/file/d/1Y-vbR94tFBlz2cU8ET8MUA9RYGK0YUlu/view?usp=drivesdk');
    expect(webViewDoc?.previewUrl).toBe('https://drive.google.com/file/d/1Y-vbR94tFBlz2cU8ET8MUA9RYGK0YUlu/preview');

    // 3. Orange site genuinely missing URL/fileId in DB -> detected cleanly as metadata-only (UUID id must NOT trigger fake Drive URL)
    const metaOnlyOrange = mapOrangeRecordToSiteRecord({
      id: 'a32bb422-ef07-4829-b2eb-8c5bb80c9bbf',
      _id: 'a32bb422-ef07-4829-b2eb-8c5bb80c9bbf',
      'Site code': '0413DE',
      المستند: '0413DE.pdf (3747.7 KB)',
      'موقف المرفقات': 'تم الارفاق',
      documentUrl: '',
    } as any);
    expect(getSiteProofDocument(metaOnlyOrange)).toBeNull();
    expect(getSiteDocumentMetadataOnly(metaOnlyOrange)).toEqual({ name: '0413DE.pdf (3747.7 KB)' });

    // 4. Orange site with nested attachments array or custom attachment link field -> resolves link instead of "مرفق بدون رابط"
    const nestedArrayOrange = mapOrangeRecordToSiteRecord({
      'Site code': '0739AL',
      المستند: '0739AL.pdf (1064.0 KB)',
      attachments: [
        {
          name: '0739AL.pdf',
          webViewLink: 'https://drive.google.com/file/d/1ZxyWVutsRqPonMlKjIh/view?usp=sharing',
        },
      ],
    } as any);
    const arrayDoc = getSiteProofDocument(nestedArrayOrange);
    expect(arrayDoc).not.toBeNull();
    expect(arrayDoc?.fileId).toBe('1ZxyWVutsRqPonMlKjIh');
    expect(arrayDoc?.url).toBe('https://drive.google.com/file/d/1ZxyWVutsRqPonMlKjIh/view?usp=drivesdk');
    expect(getSiteDocumentMetadataOnly(nestedArrayOrange)).toBeNull();

    // 5. Embedded Drive link inside custom PDF/jawaab field
    const customFieldOrange = mapOrangeRecordToSiteRecord({
      'Site code': '0233AL',
      'رابط الجواب': 'تم الرفع: https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrSt',
      المستند: '0233AL.pdf',
    } as any);
    const customDoc = getSiteProofDocument(customFieldOrange);
    expect(customDoc).not.toBeNull();
    expect(customDoc?.fileId).toBe('1AbCdEfGhIjKlMnOpQrSt');
    expect(customDoc?.previewUrl).toBe('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrSt/preview');

    // 6. Updating a metadata-only Orange record with a newly linked Google Drive URL / fileId preserves filename and clears meta-only state
    const linkedAfterEdit = mapOrangeRecordToSiteRecord({
      'Site code': '0413DE',
      المستند: '0413DE.pdf (3747.7 KB)',
      'مستند الموقف': '0413DE.pdf (3747.7 KB)',
      'موقف المرفقات': 'تم الارفاق',
      documentUrl: 'https://drive.google.com/file/d/1MnOpQrStUvWxYz123456/view?usp=drivesdk',
      attachmentUrl: 'https://drive.google.com/file/d/1MnOpQrStUvWxYz123456/view?usp=drivesdk',
      driveFileId: '1MnOpQrStUvWxYz123456',
    } as any);
    const linkedDoc = getSiteProofDocument(linkedAfterEdit);
    expect(linkedDoc).not.toBeNull();
    expect(linkedDoc?.name).toBe('0413DE.pdf (3747.7 KB)');
    expect(linkedDoc?.url).toBe('https://drive.google.com/file/d/1MnOpQrStUvWxYz123456/view?usp=drivesdk');
    expect(getSiteDocumentMetadataOnly(linkedAfterEdit)).toBeNull();
  });
});
