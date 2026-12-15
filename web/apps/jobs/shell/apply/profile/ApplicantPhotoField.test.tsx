/**
 * @vitest-environment happy-dom
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  fetchApplicantPhotoUrl: vi.fn(),
  uploadApplicantPhoto: vi.fn(),
  deleteApplicantPhoto: vi.fn(),
}));
vi.mock('@jobs/shell/hub/auto-apply/autoApplyApi', () => api);

import { ApplicantPhotoField } from './ApplicantPhotoField';

function file(name: string, type: string, size = 10) {
  return new File([new Uint8Array(size)], name, { type });
}

describe('ApplicantPhotoField', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.fetchApplicantPhotoUrl.mockResolvedValue('blob:photo');
    api.uploadApplicantPhoto.mockResolvedValue(undefined);
    api.deleteApplicantPhoto.mockResolvedValue(undefined);
  });
  afterEach(() => cleanup());

  it('uploads a picked image and reports the photo', async () => {
    const onChange = vi.fn();
    render(<ApplicantPhotoField hasPhoto={false} onChange={onChange} />);
    expect(api.fetchApplicantPhotoUrl).not.toHaveBeenCalled();
    const photo = file('me.png', 'image/png');
    fireEvent.change(screen.getByLabelText('Upload photo'), { target: { files: [photo] } });
    await waitFor(() => expect(api.uploadApplicantPhoto).toHaveBeenCalledWith(photo));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('refuses other file types and large files before uploading', async () => {
    render(<ApplicantPhotoField hasPhoto={false} onChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Upload photo'), {
      target: { files: [file('me.svg', 'image/svg+xml')] },
    });
    expect((await screen.findByRole('alert')).textContent).toBe('Use a JPEG, PNG or WebP image.');
    fireEvent.change(screen.getByLabelText('Upload photo'), {
      target: { files: [file('big.jpg', 'image/jpeg', 3 * 1024 * 1024)] },
    });
    expect((await screen.findByRole('alert')).textContent).toBe('Use an image of 2 MB or less.');
    expect(api.uploadApplicantPhoto).not.toHaveBeenCalled();
  });

  it('shows the stored photo and removes it', async () => {
    const onChange = vi.fn();
    render(<ApplicantPhotoField hasPhoto onChange={onChange} />);
    expect(((await screen.findByAltText('Your profile photo')) as HTMLImageElement).src).toBe(
      'blob:photo',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    // Removing deletes the stored photo, so it asks first; Keep backs out.
    const confirm = screen.getByRole('group', { name: 'Remove your photo?' });
    expect(api.deleteApplicantPhoto).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('group', { name: 'Remove your photo?' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Remove your photo?' })).getByRole('button', {
        name: 'Remove',
      }),
    );
    await waitFor(() => expect(api.deleteApplicantPhoto).toHaveBeenCalledTimes(1));
    expect(onChange).toHaveBeenCalledWith(false);
  });
});
