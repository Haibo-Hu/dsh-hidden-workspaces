/**
 * Browser half of dsh-hidden-workspaces.
 *
 * M1 intentionally contains only a minimal Settings section so installation
 * and slot registration can be verified before the filtering layer exists.
 */
window.__ModuleLoader__.load({
  id: 'dsh-hidden-workspaces',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    function PlaceholderPage() {
      return h(
        'div',
        { style: { padding: '24px', color: 'var(--dsw-alias-label-primary)' } },
        '隐藏工作区：插件骨架已加载',
      );
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(
          () =>
            ctx.locale.register('hiddenWorkspaces', {
              en: { nav: 'Hidden workspaces' },
              zh: { nav: '隐藏工作区' },
            }),
          'hidden-workspaces: locale',
        );
        const t = ctx.locale.bind('hiddenWorkspaces');
        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            {
              name: 'settings.section',
              id: 'hidden-workspaces',
              order: 26,
              label: () => t('nav'),
            },
            PlaceholderPage,
          ),
        );
      },
    };
  },
});
