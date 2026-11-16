import { setTimeout as delay } from 'node:timers/promises';

export async function openSettingsSection(evaluate, button) {
  await evaluate("document.querySelector('.settings-button').click()");
  const selector = JSON.stringify(`.settings-modal .${button}-button`);
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await evaluate(`document.querySelector(${selector})?.disabled === false`)) {
      await evaluate(`document.querySelector(${selector}).click()`);
      return;
    }
    await delay(50);
  }
  throw Error(`Settings entry did not open: ${button}`);
}
