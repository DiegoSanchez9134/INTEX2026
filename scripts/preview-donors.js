// The preview uses generated sample data and binds only to the local machine.
if (process.env.NODE_ENV === 'production') throw new Error('The donor preview cannot run in production.');
process.env.DONOR_PREVIEW = '1';
const app = require('../index');
const port = process.env.PORT || 3001;
app.listen(port, '127.0.0.1', () => console.log(`Fictional donor preview: http://127.0.0.1:${port}/dev/donors`));
