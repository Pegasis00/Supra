// Open while the click still has user activation, before generating/fetching.
export async function viewBillDocument(
  load: () => Promise<Blob>,
  notify: (message: string) => void
): Promise<void> {
  const popup = window.open('', '_blank');
  if (!popup) {
    notify(
      'Your browser blocked the bill viewer. Allow popups for this site and try View again.'
    );
    return;
  }
  popup.opener = null;
  popup.document.title = 'Bill preview';
  popup.document.body.textContent = 'Preparing bill preview...';
  let url: string | null = null;
  try {
    const blob = await load();
    if (popup.closed) return;
    url = URL.createObjectURL(blob);
    popup.location.replace(url);
    const previewUrl = url;
    setTimeout(() => URL.revokeObjectURL(previewUrl), 60000);
  } catch (error) {
    if (url) URL.revokeObjectURL(url);
    popup.close();
    notify(
      error instanceof Error
        ? error.message
        : 'Could not open the bill. Please try again.'
    );
  }
}
