const copyButton = document.getElementById('copy-template');
copyButton?.addEventListener('click', async () => {
  const source = document.getElementById('template');
  const status = copyButton.nextElementSibling;
  try {
    await navigator.clipboard.writeText(source.value);
    status.textContent = 'HTML copied.';
  } catch {
    source.focus();
    source.select();
    status.textContent = 'Use Copy on the selected HTML.';
  }
});
