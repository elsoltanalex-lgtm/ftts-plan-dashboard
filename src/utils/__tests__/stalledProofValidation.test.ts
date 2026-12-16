import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  MAX_STALLED_PROOF_FILE_BYTES,
  STALLED_PERMIT_REASON_OPTIONS,
  STALLED_PROOF_FILE_ACCEPT,
  STALLED_PROOF_REQUIRED_ERROR,
  STALLED_PROOF_SECTION_TITLE,
  hasValidStalledProofAttachment,
  mergeStalledReasonOptions,
  requiresStalledPermitProof,
  validateStalledProofFile,
} from '../stalledProofValidation';
import { getSiteStalledProofDocument } from '../proofDocument';
import { uploadStalledProofAttachment } from '../../lib/supabase';

describe('Stalled permit proof conditional rule & mandatory validation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('exposes exact section title, accept filter, error alert, and option list', () => {
    expect(STALLED_PROOF_SECTION_TITLE).toBe(
      'إثبات موقف التعذر (جواب / مستند تصاريح أو تصاريح دخول) *'
    );
    expect(STALLED_PROOF_REQUIRED_ERROR).toBe(
      'يجب إرفاق مستند إثبات (PDF أو صورة) لتأكيد حالة متعذر تصاريح / تصاريح دخول قبل الحفظ'
    );
    expect(STALLED_PROOF_FILE_ACCEPT).toBe('.pdf,application/pdf,image/*');
    expect(STALLED_PERMIT_REASON_OPTIONS).toEqual(['متعذر تصاريح', 'متعذر تصاريح دخول']);
  });

  it('detects "متعذر" + "متعذر تصاريح" / "متعذر تصاريح دخول" across Arabic spacing and hamza variations while leaving normal sites untouched', () => {
    expect(requiresStalledPermitProof('متعذر', 'متعذر تصاريح')).toBe(true);
    expect(requiresStalledPermitProof('متعذر', '  متعذر   تصاريح   دخول  ')).toBe(true);
    expect(requiresStalledPermitProof('متعذرات', 'متعذر تصاريح دخول')).toBe(true);
    expect(requiresStalledPermitProof('متعذر', 'متعذر  تصاريح  الدخول')).toBe(true);

    // Non-permit stalled reasons and normal classifications must NOT trigger mandatory stalled-permit proof
    expect(requiresStalledPermitProof('متعذر', 'ارتفاع التكلفة')).toBe(false);
    expect(requiresStalledPermitProof('متعذر', 'تكلفه مرتفعه')).toBe(false);
    expect(requiresStalledPermitProof('جاري العمل مدني', 'متعذر تصاريح')).toBe(false);
    expect(requiresStalledPermitProof('تم الانتهاء', '')).toBe(false);
  });

  it('requires either an already-uploaded URL or an active/non-failed file before allowing Save', () => {
    expect(hasValidStalledProofAttachment({ 'المستند': 'Doc-123.pdf' })).toBe(false);
    expect(hasValidStalledProofAttachment({})).toBe(false);
    expect(
      hasValidStalledProofAttachment({
        stalledProofUrl: 'https://drive.google.com/file/d/1PermitProofAbc/view?usp=drivesdk',
        stalledProofName: 'permit_letter.pdf',
      })
    ).toBe(true);
    expect(
      hasValidStalledProofAttachment({
        documentUrl: 'https://drive.google.com/file/d/1LegacyProofXyz/view?usp=drivesdk',
      })
    ).toBe(true);

    const file = new File(['%PDF-1.4'], 'letter.pdf', { type: 'application/pdf' });
    expect(hasValidStalledProofAttachment({}, { pendingFile: file })).toBe(true);
    expect(hasValidStalledProofAttachment({}, { pendingFile: file, uploadFailed: true })).toBe(false);
  });

  it('validates PDF and image formats while rejecting unsupported files and files > 15 MB', () => {
    expect(
      validateStalledProofFile({ name: 'permit.pdf', type: 'application/pdf', size: 250_000 })
    ).toEqual({ valid: true, kind: 'pdf' });
    expect(
      validateStalledProofFile({ name: 'entry-permit.png', type: 'image/png', size: 120_000 })
    ).toEqual({ valid: true, kind: 'image' });
    expect(
      validateStalledProofFile({ name: 'scan.jpg', type: 'image/jpeg', size: 800_000 })
    ).toEqual({ valid: true, kind: 'image' });

    const invalidType = validateStalledProofFile({
      name: 'notes.txt',
      type: 'text/plain',
      size: 100,
    });
    expect(invalidType.valid).toBe(false);
    expect(invalidType.error).toBe(STALLED_PROOF_REQUIRED_ERROR);

    const tooLarge = validateStalledProofFile({
      name: 'huge.pdf',
      type: 'application/pdf',
      size: MAX_STALLED_PROOF_FILE_BYTES + 1,
    });
    expect(tooLarge.valid).toBe(false);
  });

  it('routes both PDF and image stalled proof files through /api/drive/upload and resolves details preview links', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            provider: 'google-drive',
            fileId: '1StalledDrivePdf1',
            webViewLink: 'https://drive.google.com/file/d/1StalledDrivePdf1/view?usp=drivesdk',
            mimeType: 'application/pdf',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            provider: 'google-drive',
            fileId: '1StalledDriveImg2',
            webViewLink: 'https://drive.google.com/file/d/1StalledDriveImg2/view?usp=drivesdk',
            mimeType: 'image/png',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

    const pdfRes = await uploadStalledProofAttachment(
      new File(['%PDF-1.4'], 'permit-refusal.pdf', { type: 'application/pdf' })
    );
    expect(pdfRes.success).toBe(true);
    expect(pdfRes.fileId).toBe('1StalledDrivePdf1');
    expect(pdfRes.storageProvider).toBe('google-drive');

    const imgRes = await uploadStalledProofAttachment(
      new File(['pngbytes'], 'gate-letter.png', { type: 'image/png' })
    );
    expect(imgRes.success).toBe(true);
    expect(imgRes.fileId).toBe('1StalledDriveImg2');
    expect(String(fetchSpy.mock.calls[0][0])).toBe('/api/drive/upload');
    expect(String(fetchSpy.mock.calls[1][0])).toBe('/api/drive/upload');

    const resolvedDoc = getSiteStalledProofDocument({
      siteCode: 'VDF-901',
      classification: 'متعذر',
      obstacleReason: 'متعذر تصاريح دخول',
      stalledProofUrl: pdfRes.url,
      stalledProofName: 'permit-refusal.pdf',
      stalledProofDriveFileId: pdfRes.fileId,
    });
    expect(resolvedDoc).not.toBeNull();
    expect(resolvedDoc?.isGoogleDrive).toBe(true);
    expect(resolvedDoc?.previewUrl).toBe(
      'https://drive.google.com/file/d/1StalledDrivePdf1/preview'
    );
    expect(resolvedDoc?.name).toBe('permit-refusal.pdf');
  });

  it('merges stalled permit reasons safely without normalized duplicates', () => {
    const merged = mergeStalledReasonOptions(['تكلفه مرتفعه', 'متعذر  تصاريح', 'اعتراض اهالي']);
    expect(merged).toContain('متعذر تصاريح');
    expect(merged).toContain('متعذر تصاريح دخول');
    expect(merged.filter((x) => x.includes('تصاريح')).length).toBe(2);
  });

  it('blocks transition into "متعذر تصاريح" from reusing a previous non-stalled documentUrl unless explicit stalledProofUrl is attached', () => {
    const previousStatusRecord = {
      'التصنيف': 'متعذر',
      'اسباب التعذر': 'متعذر تصاريح',
      documentUrl: 'https://drive.google.com/file/d/1PreviousCivilDoc/view',
      attachmentUrl: 'https://drive.google.com/file/d/1PreviousCivilDoc/view',
      'المستند': 'previous-civil-doc.pdf',
    };

    // With allowLegacyDocumentFallback=false (transitioning from another status), old documentUrl does NOT satisfy stalled proof
    expect(
      hasValidStalledProofAttachment(previousStatusRecord, {
        allowLegacyDocumentFallback: false,
      })
    ).toBe(false);

    // Once user uploads an explicit stalled permit proof, validation succeeds
    expect(
      hasValidStalledProofAttachment(
        {
          ...previousStatusRecord,
          stalledProofUrl: 'https://drive.google.com/file/d/1NewPermitProof/view',
          stalledProofName: 'permit-refusal.pdf',
        },
        { allowLegacyDocumentFallback: false }
      )
    ).toBe(true);
  });
});
