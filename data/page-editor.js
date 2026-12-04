const text = (id, label, selector, singleLine = false) => ({ id, label, selector, kind: 'text', singleLine });
const photo = (id, label, selector) => ({ id, label, selector, kind: 'photo' });

// These selectors tell the page editor which text and photos can be changed.
const pages = {
  home: {
    url: '/',
    fields: [
      photo('banner-photo', 'Banner photo', '.home-hero-photo img'),
      text('banner', 'Banner headline', '#home-slogan'),
      text('banner-button', 'Banner button label', '.home-hero-button-label', true),
      text('purpose', 'Purpose statement', '.home-hero-content p'),
      text('approach-title', 'Approach heading', '#pillars-heading', true),
      ...['Education', 'Basic Human Needs', 'Job Creation'].flatMap((label, index) => {
        const card = '.pillar-card:nth-child(' + (index + 1) + ')';
        return [
          photo('approach-' + index + '-photo', label + ' photo', card + ' img'),
          text('approach-' + index + '-title', label + ' title', card + ' h3', true),
          text('approach-' + index + '-copy', label + ' description', card + ' .pillar-body > p'),
          text('approach-' + index + '-learn', label + ' disclosure label', card + ' .pillar-learn-label', true),
          ...Array.from({ length: index === 2 ? 2 : 3 }, (_, item) =>
            text('approach-' + index + '-bullet-' + item, label + ' bullet ' + (item + 1), card + ' li:nth-child(' + (item + 1) + ')'))
        ];
      }),
      text('impact-title', 'Impact heading', '#impact-heading', true),
      ...['Clean water and sanitation', 'Education', 'Safe homes and food support', 'Job creation'].flatMap((label, index) => {
        const slide = '.impact-slide:nth-child(' + (index + 1) + ')';
        return [photo('impact-' + index + '-photo', label + ' impact photo', slide + ' img'),
          text('impact-' + index, label + ' impact caption', slide + ' p')];
      }),
      text('impact-source', 'Reporting note', '.impact-source', true),
      text('bottom-button', 'Bottom button label', '.bottom-action .editable-button-label', true)
    ]
  },
  about: {
    url: '/about',
    fields: [
      text('heading', 'Page title', '.page-hero h1', true),
      text('intro', 'Page subtitle', '.page-hero h1 + p'),
      ...['vision','mission'].flatMap((id, index) => {
        const area = '#vision .story-grid > div:nth-child(' + (index + 1) + ')';
        return [text(id + '-title', id + ' heading', area + ' h2', true), text(id, id + ' description', area + ' p')];
      }),
      text('story-title', 'Founding story heading', '#our-story h2', true),
      photo('founders-photo', 'Founders photo', '.founders-photo'),
      ...[1, 2, 3].map(index => text('story-' + index, 'Founding story paragraph ' + index, '#our-story p:nth-child(' + index + ')')),
      text('values-title', 'Values heading', '#values-heading', true),
      ...[1, 2, 3, 4, 5].flatMap(index => {
        const value = '.values-grid li:nth-child(' + index + ')';
        return [text('value-' + index + '-title', 'Value ' + index + ' title', value + ' h3', true),
          text('value-' + index + '-copy', 'Value ' + index + ' description', value + ' p')];
      }),
      text('financial-title', 'Financial oversight heading', '#financial-oversight-heading', true),
      ...[1, 2].map(index => text('financial-' + index, 'Financial oversight paragraph ' + index, '.financial-oversight-copy p:nth-child(' + index + ')')),
      text('next-title', 'Future plans heading', '#next-heading', true),
      text('next-copy', 'Future plans introduction', '#next-heading + p'),
      ...[1, 2].flatMap(index => {
        const pilot = '#next-heading ~ .program-grid article:nth-child(' + index + ')';
        return [text('pilot-' + index + '-title', 'Pilot ' + index + ' title', pilot + ' h3', true),
          text('pilot-' + index + '-copy', 'Pilot ' + index + ' description', pilot + ' p')];
      }),
      text('expanding-reach-title', 'Expanding reach title', '#next-heading ~ .program-grid article:nth-child(3) h3', true),
      text('expanding-reach-copy', 'Expanding reach description', '#next-heading ~ .program-grid article:nth-child(3) p'),
      text('bottom-button', 'Bottom button label', '.bottom-action .editable-button-label', true)
    ]
  },
  involved: {
    url: '/get-involved',
    fields: [
      text('heading', 'Page title', '.page-hero h1', true),
      text('intro', 'Page introduction', '.page-hero h1 + p'),
      ...[1, 2, 3, 4].flatMap(index => {
        const card = '.path-grid article:nth-child(' + index + ')';
        return [text('path-' + index + '-title', 'Option ' + index + ' title', card + ' h3', true),
          text('path-' + index + '-copy', 'Option ' + index + ' description', card + ' p')];
      }),
      text('inquiry-title', 'Inquiry form heading', '#inquiry-heading', true),
      text('inquiry', 'Inquiry form introduction', '#inquiry-heading + p'),
      text('email-subject', 'Thank-you email subject', '#automated-email-subject', true),
      text('email-body', 'Thank-you email message', '#automated-email-body')
    ]
  },
  privacy: {
    url: '/privacy',
    fields: [
      text('heading', 'Page title', '#privacy-title', true),
      text('policy-title', 'Privacy section heading', '#privacy-policy-title', true),
      text('policy-copy', 'Privacy information', '#privacy-policy-copy')
    ]
  }
};

// The editor can also offer these existing site photos as choices.
const photos = [
    ['corey-and-janis-with-community-at-beach.jpg', 'Founders with community members', 'Corey and Janis Lindley with community members by the shore'],
    ['waterfront-village-and-pier.jpg', 'Waterfront village and pier', 'A wooden pier leading to a waterfront village in the Solomon Islands'],
    ['home-construction.jpg', 'Home construction', 'A timber home under construction'],
    ['wash-station-water-tank-and-sink.jpg', 'Water tank and washing station', 'A water tank and concrete washing sink'],
    ['two-women-at-water-tank-and-sink.jpg', 'Water tank visit', 'Two women beside a water tank and sink'],
    ['education-school-group.jpg', 'School group', 'Students in green uniforms gathered outside their school'],
    ['education-classroom-visit.jpg', 'Classroom visit', 'Students in green uniforms during a classroom visit'],
    ['home-repair-after.jpg', 'Completed home repair', 'A blue home with a covered porch after repairs'],
    ['home-repair-before.jpg', 'Home before repairs', 'A home with corrugated walls before repairs'],
    ['crew-laying-concrete-blocks.jpg', 'Crew laying blocks', 'A crew laying concrete blocks at a project site'],
    ['small-business-classes.jpg', 'Small business class', 'Participants gathered around a table during a small business class']
  ].map(([file, label, alt]) => ({ src: `/images/${file}`, label, alt }));

module.exports = { pages, photos };
