import React from 'react';
import { render, unmountComponentAtNode } from 'react-dom';
import { act, Simulate } from 'react-dom/test-utils';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';

import SmartPodDemo from './SmartPodDemo';

const findButton = (container, label) => Array.from(container.querySelectorAll('button'))
  .find(button => button.textContent.includes(label));

// The component confirms output 650 ms after a start request.
const AFTER_START_TRANSITION_MS = 700;

const CONTROLS = 'button, input:not([type="hidden"]), select, textarea, a[href], [role="slider"]';

const controls = container => Array.from(container.querySelectorAll(CONTROLS));

// Enough of the accessible-name algorithm to catch a control that has no name
// or whose name paraphrases away the text on screen.
const accessibleName = element => {
  const label = element.getAttribute('aria-label');
  if (label) return label.trim();

  const labelledBy = element.getAttribute('aria-labelledby');
  if (labelledBy) {
    const referenced = labelledBy.split(' ')
      .map(id => (document.getElementById(id) || {}).textContent || '')
      .join(' ')
      .trim();
    if (referenced) return referenced;
  }

  if (element.id) {
    const associated = document.querySelector(`label[for="${element.id}"]`);
    if (associated) return associated.textContent.trim();
  }

  const wrapping = element.closest('label');
  if (wrapping) return wrapping.textContent.trim();

  return element.textContent.trim();
};

const identify = element => [
  element.tagName.toLowerCase(),
  element.type ? `[${element.type}]` : '',
  element.id ? `#${element.id}` : ''
].join('');

describe('SmartPodDemo', () => {
  let container;

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement('div');
    document.body.appendChild(container);
    act(() => {
      render(
        <MemoryRouter>
          <SmartPodDemo />
        </MemoryRouter>,
        container
      );
    });
  });

  afterEach(() => {
    act(() => {
      unmountComponentAtNode(container);
    });
    container.remove();
    vi.useRealTimers();
  });

  test('renders public controls and the real-billing disclosure', () => {
    expect(container.textContent).toContain('Interactive simulator');
    expect(findButton(container, 'Start session')).toBeTruthy();
    expect(findButton(container, 'Inject thermal fault')).toBeTruthy();
    expect(container.textContent).toContain('Real billing requires a certified meter');
  });
  test.each([
    ['button', 'Start session'],
    ['button', 'Stop safely'],
    ['button', 'Inject thermal fault'],
    ['button', 'Reset'],
    ['switch', 'Cloud connection available'],
    ['slider', 'Simulated current limit'],
    ['field', 'Nominal voltage'],
    ['field', 'Energy ₹/kWh'],
    ['field', 'Session fee ₹'],
    ['field', 'Time ₹/min'],
    ['field', 'Tax %']
  ])('names the %s control "%s" exactly as it reads on screen', (_kind, name) => {
    expect(controls(container).map(accessibleName)).toContain(name);
  });

  // The name a voice-control user speaks is the text they can see, so a label
  // that paraphrases the visible text locks them out (WCAG 2.5.3 Label in
  // Name). An unnamed control locks out screen readers outright.
  test('names every control, and never with text that hides what is on screen', () => {
    const offenders = controls(container)
      .map(control => ({
        control: identify(control),
        name: accessibleName(control),
        visible: control.textContent.trim()
      }))
      .filter(({ name, visible }) => !name || (visible && !name.includes(visible)))
      .map(({ control, name, visible }) => `${control}: visible "${visible}" vs name "${name}"`);

    expect(offenders).toEqual([]);
  });

  test('exposes session state through a live region and enables stop and fault once started', () => {
    const status = container.querySelector('[role="status"]');
    expect(status).toBeTruthy();

    const start = findButton(container, 'Start session');
    const stop = findButton(container, 'Stop safely');
    const fault = findButton(container, 'Inject thermal fault');

    expect(stop.disabled).toBe(true);
    expect(fault.disabled).toBe(true);

    act(() => {
      start.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      vi.advanceTimersByTime(AFTER_START_TRANSITION_MS);
    });

    expect(status.textContent).toContain('Contactor feedback: closed');
    expect(stop.disabled).toBe(false);
    expect(fault.disabled).toBe(false);
  });

  test('starts, advances, and safely completes a simulated session', () => {
    act(() => {
      findButton(container, 'Start session').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      vi.advanceTimersByTime(1700);
    });

    expect(container.textContent).toContain('Delivering energy');
    expect(container.textContent).not.toContain('0.000 kWh');

    act(() => {
      findButton(container, 'Stop safely').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      vi.advanceTimersByTime(500);
    });

    expect(container.textContent).toContain('Session complete');
    expect(container.textContent).toContain('Contactor feedback: open');
  });

  const toggleNetwork = () => {
    act(() => {
      container.querySelector('input[type="checkbox"]').click();
    });
  };

  const clickButton = label => {
    act(() => {
      findButton(container, label).click();
    });
  };

  const advance = ms => {
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  };

  test('cancels a pending start on disconnect and never closes on reconnect', () => {
    clickButton('Start session');
    toggleNetwork();
    toggleNetwork();
    advance(2000);
    expect(container.textContent).toContain('Available');
    expect(container.textContent).toContain('Contactor feedback: open');
    expect(container.textContent).toContain('00:00:00');
  });

  test('rejects a starting fee at the amount limit and keeps the completed estimate', () => {
    const fee = container.querySelector('#tariff-session-fee');
    const changeFee = value => {
      act(() => {
        Simulate.change(fee, { target: { value } });
      });
    };
    expect(container.textContent).toContain('0.1 kWh · 120 s · ₹10.00');
    changeFee('10');
    expect(findButton(container, 'Start session').disabled).toBe(true);
    changeFee('8.47');
    clickButton('Start session');
    advance(1000);
    expect(container.textContent).toContain('Stop reason: Estimated amount limit');
    advance(500);
    expect(container.textContent).toContain('Session complete');
    expect(container.textContent).toContain('Estimated total₹10.01');
    changeFee('0');
    expect(container.textContent).toContain('₹8.47');
    clickButton('Start session');
    expect(container.textContent).not.toContain('Stop reason:');
    expect(container.textContent).not.toContain('₹8.47');
  });

  test('lets a thermal fault override a pending automatic stop', () => {
    clickButton('Start session');
    advance(120000);
    expect(container.textContent).toContain('Stop reason: Duration limit');
    clickButton('Inject thermal fault');
    advance(1000);
    expect(container.textContent).toContain('Stop reason: Thermal fault');
    expect(container.textContent).toContain('Faulted · output open');
  });

  test('requires an online start and keeps the offline limit stop after reconnecting', () => {
    toggleNetwork();
    expect(findButton(container, 'Start session').disabled).toBe(true);
    toggleNetwork();
    expect(container.textContent).toContain('Available');

    clickButton('Start session');
    advance(AFTER_START_TRANSITION_MS);
    toggleNetwork();
    advance(2000);
    expect(container.textContent).toContain('Delivering energy');
    expect(container.textContent).toContain('00:00:02');

    advance(125000);
    advance(500);
    expect(container.textContent).toContain('Session complete');
    expect(container.textContent).toContain('Stop reason: Duration limit');
    expect(findButton(container, 'Start session').disabled).toBe(true);
    toggleNetwork();
    expect(findButton(container, 'Start session').disabled).toBe(false);
    const completed = container.textContent;
    advance(5000);
    expect(container.textContent).toBe(completed);
    expect(container.textContent).toContain('Contactor feedback: open');
  });

  test.each([
    ['Stop safely', 'Manual stop'],
    ['Inject thermal fault', 'Thermal fault']
  ])('honors %s offline without another meter tick', (action, reason) => {
    clickButton('Start session');
    advance(1700);
    toggleNetwork();
    clickButton(action);
    expect(container.textContent).toContain(`Stop reason: ${reason}`);
    expect(container.textContent).toContain('0.00 kW');
    advance(500);
    expect(container.textContent).toContain('00:00:01');
    const stopped = container.textContent;
    advance(5000);
    expect(container.textContent).toBe(stopped);
  });

  test('opens the simulated contactor when a thermal fault is injected', () => {
    act(() => {
      findButton(container, 'Start session').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    act(() => {
      vi.advanceTimersByTime(700);
    });
    act(() => {
      findButton(container, 'Inject thermal fault').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(container.textContent).toContain('Faulted · output open');
    expect(container.textContent).toContain('Contactor feedback: open');
    expect(container.textContent).toContain('0.00 kW');
  });
});
